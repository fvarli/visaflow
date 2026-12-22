#!/usr/bin/env node
/**
 * The launch smoke test: a real Chrome, a production build, a whole dossier.
 *
 *   node scripts/smoke.mjs                      # serves ./dist with its _headers
 *   node scripts/smoke.mjs --dist other/dist
 *   node scripts/smoke.mjs --url https://…      # the published site
 *   node scripts/smoke.mjs --only first-date    # one scenario
 *   node scripts/smoke.mjs --shots dir          # also save screenshots
 *
 * Synthetic data only. Every scenario has a browser context of its own, so none
 * can see another's storage and all can run at once; nothing it creates outlives
 * the run or leaves this machine, including against the published site.
 *
 * Visible text is read from the locale files, so a reworded label does not break
 * it, and both languages go through the same steps.
 */
import { createServer } from 'node:http'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, normalize, resolve } from 'node:path'
import { launchChrome, connect, createChecklist } from './qa-cdp.mjs'

const args = process.argv.slice(2)
const option = (name) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : undefined
}
const root = resolve(import.meta.dirname, '..')

// ---------------------------------------------------------------- local server

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}

/** `_headers`, as the host reads it, so the CSP is tested before it is live. */
function parseHeaders(file) {
  const rules = []
  if (!existsSync(file)) return rules
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (line.startsWith('/')) rules.push([line.trim(), []])
    else if (line.trim()) {
      const at = line.indexOf(':')
      rules
        .at(-1)[1]
        .push([line.slice(0, at).trim(), line.slice(at + 1).trim()])
    }
  }
  return rules
}

async function serve(dist) {
  const rules = parseHeaders(join(dist, '_headers'))
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    let file = join(dist, normalize(path))
    if (!existsSync(file) || !statSync(file).isFile()) {
      file = join(dist, 'index.html')
    }
    res.setHeader(
      'Content-Type',
      TYPES[extname(file)] ?? 'application/octet-stream'
    )
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate')
    for (const [pattern, headers] of rules) {
      const prefix = pattern.replace(/\*$/, '')
      if (
        pattern === path ||
        (pattern.endsWith('*') && path.startsWith(prefix))
      ) {
        for (const [name, value] of headers) res.setHeader(name, value)
      }
    }
    res.end(readFileSync(file))
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return { origin: `http://127.0.0.1:${server.address().port}`, server }
}

// -------------------------------------------------------------------- language

function translator(locale) {
  const cache = {}
  return (key) => {
    const [ns, path] = key.split(':')
    cache[ns] ??= JSON.parse(
      readFileSync(join(root, `src/i18n/locales/${locale}/${ns}.json`), 'utf8')
    )
    const value = path
      .split('.')
      .reduce((node, part) => node?.[part], cache[ns])
    if (typeof value !== 'string') throw new Error(`No text for ${key}`)
    return value
  }
}

// ---------------------------------------------------------------- page helpers

/** Runs in the page: everything a scenario does to it, as a user would. */
function installHelpers() {
  const visible = (el) => el.getClientRects().length > 0
  const label = (el) => (el.textContent ?? '').replace(/\*/g, '').trim()
  const last = (list) => list[list.length - 1]
  window.__qa = {
    button: (text) =>
      last(
        [...document.querySelectorAll('button, a')].filter(
          (el) => visible(el) && !el.disabled && label(el) === text
        )
      ),
    field: (text) => {
      const scope = document.querySelector('[role=dialog]') ?? document
      const found = [...scope.querySelectorAll('label')].find(
        (el) => visible(el) && el.firstChild?.textContent.trim() === text
      )
      return found && document.getElementById(found.htmlFor)
    },
    type: (el, value) => {
      const proto =
        el instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype
      el.focus()
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
      el.blur()
    },
    key: (el, key) => {
      el.focus()
      el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
    },
    option: (text) =>
      [...document.querySelectorAll('[role=option]')].find(
        (el) => label(el) === text
      ),
  }
}

async function open(browser, origin, { locale = 'tr', viewport } = {}) {
  const { browserContextId } = await browser.send('Target.createBrowserContext')
  const page = await browser.newPage('about:blank', { browserContextId })
  const requests = []
  await page.send('Network.enable')
  browser.on((msg) => {
    if (msg.sessionId !== page.sessionId) return
    if (msg.method === 'Network.requestWillBeSent') {
      requests.push(msg.params.request.url)
    }
  })
  await page.setViewport(...(viewport ?? [1280, 900]))
  const helpers = await page.addInitScript(installHelpers)
  await page.reload(`${origin}/welcome`)
  if (locale !== 'tr') {
    await page.evaluate(
      (l) => localStorage.setItem('visaflow-locale', l),
      locale
    )
    await page.reload()
  }

  /** What to do when the browser asks before leaving; `true` leaves. */
  const prompts = { seen: 0, leave: true }
  browser.on((msg) => {
    if (msg.sessionId !== page.sessionId) return
    if (msg.method !== 'Page.javascriptDialogOpening') return
    prompts.seen += 1
    // Unanswered, it would freeze every page of this browser.
    void page.send('Page.handleJavaScriptDialog', { accept: prompts.leave })
  })

  const t = translator(locale)
  const wait = async (what, fn, ...rest) => {
    const deadline = Date.now() + 15_000
    for (;;) {
      if (await page.evaluate(fn, ...rest)) return
      if (Date.now() > deadline) {
        const text = await page.evaluate(() =>
          (document.querySelector('main') ?? document.body).innerText.slice(
            0,
            400
          )
        )
        throw new Error(
          `Never appeared: ${what}. On screen: ${JSON.stringify(text)}`
        )
      }
      await new Promise((r) => setTimeout(r, 50))
    }
  }

  const ui = {
    page,
    t,
    origin,
    requests,
    prompts,
    async click(key) {
      await wait(`button ${key}`, (x) => Boolean(window.__qa.button(x)), t(key))
      await page.evaluate((x) => window.__qa.button(x).click(), t(key))
      await page.settle(80)
    },
    async fill(key, value) {
      await wait(`field ${key}`, (x) => Boolean(window.__qa.field(x)), t(key))
      await page.evaluate(
        (x, v) => window.__qa.type(window.__qa.field(x), v),
        t(key),
        value
      )
      await page.settle(40)
    },
    /** A Radix select, driven by keyboard because it ignores synthetic clicks. */
    async choose(id, key) {
      await wait(`#${id}`, (x) => Boolean(document.getElementById(x)), id)
      await page.evaluate(
        (x) => window.__qa.key(document.getElementById(x), 'Enter'),
        id
      )
      await wait(`option ${key}`, (x) => Boolean(window.__qa.option(x)), t(key))
      await page.evaluate(
        (x) => window.__qa.key(window.__qa.option(x), 'Enter'),
        t(key)
      )
      await page.settle(80)
    },
    async country(id, key) {
      await wait(`#${id}`, (x) => Boolean(document.getElementById(x)), id)
      await page.evaluate((x) => document.getElementById(x).click(), id)
      await wait(
        `country ${key}`,
        (x) => Boolean(window.__qa.option(x)),
        t(key)
      )
      await page.evaluate((x) => window.__qa.option(x).click(), t(key))
      await page.settle(80)
    },
    /** The wizards read `?step=` when they open, so always arrive from outside. */
    async go(path) {
      await page.goto('/notes', { settleMs: 30 })
      await wait('the Notes page', isNotes, t('notes:title'), true)
      await page.goto(path, { settleMs: 100 })
      // The old page stays up until the new one has loaded, heading and all.
      await wait(
        `a page other than Notes at ${path}`,
        isNotes,
        t('notes:title'),
        false
      )
      await ui.heading()
    },
    /**
     * A page is "there" once its own h1 is; a crash replaces it. The print
     * sheet with nothing to print has no h1, only a way back.
     */
    async heading() {
      const find = () =>
        document.querySelector(
          location.pathname === '/review/print' ? 'h1, a[href="/review"]' : 'h1'
        )?.textContent ?? ''
      await wait('a page heading', find)
      return page.evaluate(find)
    },
    text: () => page.evaluate(() => document.querySelector('main').innerText),
    /** What the user would find in the downloaded file. */
    async exported() {
      await ui.go(SETTINGS)
      await page.evaluate(() => {
        window.__file = null
        const original = URL.createObjectURL
        URL.createObjectURL = (blob) => {
          URL.createObjectURL = original
          window.__file = blob.text()
          return original.call(URL, blob)
        }
      })
      await ui.click('settings:importExport.exportAction')
      return page.evaluate(() => window.__file)
    },
    async import(json) {
      await wait('file input', () =>
        Boolean(document.querySelector('input[type=file]'))
      )
      await page.evaluate((content) => {
        const input = document.querySelector('input[type=file]')
        const files = new DataTransfer()
        files.items.add(
          new File([content], 'backup.json', { type: 'application/json' })
        )
        input.files = files.files
        input.dispatchEvent(new Event('change', { bubbles: true }))
      }, json)
      await page.settle(600)
    },
    /** Autosave is debounced; wait for it to reach storage, then really reload. */
    async reload() {
      await page.settle(AUTOSAVED)
      const before = prompts.seen
      await page.reload()
      if (prompts.seen > before)
        throw new Error('Asked about work already saved')
      await ui.heading()
    },
    async close() {
      await page.removeInitScript(helpers)
      await page.close()
      await browser.send('Target.disposeBrowserContext', { browserContextId })
    },
  }
  return ui
}

const isNotes = (title, expected) =>
  (document.querySelector('h1')?.textContent === title) === expected

async function createDossier(ui) {
  await ui.click('onboarding:welcome.getStarted')
  await ui.click('onboarding:actions.continue')
  await ui.click('onboarding:create.createAction')
  await ui.click('onboarding:ready.continue')
}

/** Longer than the autosave debounce: by now the edit is in storage. */
const AUTOSAVED = 1500
const SETTINGS = '/settings?section=importExport'

const ROUTES = [
  '/dashboard',
  '/applicant',
  '/trip',
  '/employment',
  '/finance',
  '/sponsors',
  '/documents',
  '/timeline',
  '/consistency-checks',
  '/review',
  '/notes',
  '/dossiers',
  '/settings',
  '/review/print',
]

/** Every route by its own address: a full load each, so storage is re-read. */
async function sweep(ui) {
  const crash = ui.t('common:errorPages.crash.title')
  const bad = []
  await ui.page.settle(AUTOSAVED)
  for (const route of ROUTES) {
    await ui.page.reload(ui.origin + route, { waitUntilIdleMs: 50 })
    const heading = await ui.heading()
    const text = await ui.page.evaluate(() => document.body.innerText)
    if (heading === crash || /undefined|NaN|Invalid Date/.test(text))
      bad.push(route)
  }
  return bad.length === 0 || `broken: ${bad.join(', ')}`
}

/** `true`, or the first place where two backups differ. */
function sameBackup(a, b) {
  const differ = (x, y, path) => {
    if (x === y) return null
    if (typeof x !== 'object' || typeof y !== 'object' || !x || !y) {
      return `${path}: ${JSON.stringify(x)} ≠ ${JSON.stringify(y)}`
    }
    for (const key of new Set([...Object.keys(x), ...Object.keys(y)])) {
      const found = differ(x[key], y[key], `${path}.${key}`)
      if (found) return found
    }
    return null
  }
  const [x, y] = [JSON.parse(a), JSON.parse(b)]
  delete x.exportedAt
  delete y.exportedAt
  return differ(x, y, 'backup') ?? true
}

/** Clean console, and not one request that left the origin. */
function quiet(ui) {
  const { console: logged, page: thrown } = ui.page.errors
  const foreign = ui.requests.filter(
    (url) => !url.startsWith(ui.origin) && !/^(data|blob|about):/.test(url)
  )
  const all = [...logged, ...thrown, ...foreign]
  return all.length === 0 || all.slice(0, 3).join(' | ')
}

// ------------------------------------------------------------------- scenarios

const OCCUPATIONS = {
  company_owner: { status: 'self_employed', source: 'self' },
  employee: { status: 'employed', source: 'mixed', locale: 'en' },
  independent_professional: {
    status: 'self_employed',
    source: 'self',
    viewport: [390, 844],
  },
}

const journey = (occupation) => async (browser, origin, list, shot) => {
  const { status, source, locale, viewport } = OCCUPATIONS[occupation]
  const ui = await open(browser, origin, { locale, viewport })
  const { check } = list
  await createDossier(ui)

  await ui.go('/applicant')
  await ui.fill('applicant:fields.firstName', 'Test')
  await ui.fill('applicant:fields.lastName', 'Applicant')
  await ui.fill('applicant:fields.dateOfBirth', '1990-01-01')
  await ui.go('/applicant?step=passport')
  await ui.fill('applicant:fields.passportNumber', 'T00000000')
  await ui.fill('applicant:fields.passportIssueDate', '2025-01-01')
  await ui.fill('applicant:fields.passportExpiry', '2034-12-31')

  await ui.go('/trip')
  await ui.fill('trip:dates.entryDate', '2027-05-01')
  await ui.fill('trip:dates.exitDate', '2027-05-08')
  await ui.go('/trip?step=route')
  await ui.click('trip:route.add')
  await ui.fill('trip:route.fields.city', 'Berlin')
  await ui.country('route-stop-country', 'visa-domain:countries.DE')
  await ui.fill('trip:route.fields.arrival', '2027-05-01')
  await ui.fill('trip:route.fields.departure', '2027-05-08')
  await ui.click('trip:collection.save')
  await ui.go('/trip?step=transportation')
  await ui.click('trip:transportation.add')
  await ui.fill('trip:transportation.fields.departureCity', 'Istanbul')
  await ui.fill('trip:transportation.fields.arrivalCity', 'Berlin')
  await ui.fill('trip:transportation.fields.departureDate', '2027-05-01')
  await ui.click('trip:collection.save')
  await ui.go('/trip?step=accommodation')
  await ui.click('trip:accommodation.add')
  await ui.fill('trip:accommodation.fields.name', 'Test Hotel')
  await ui.fill('trip:accommodation.fields.city', 'Berlin')
  await ui.fill('trip:accommodation.fields.checkIn', '2027-05-01')
  await ui.fill('trip:accommodation.fields.checkOut', '2027-05-08')
  await ui.click('trip:collection.save')

  await ui.go('/finance')
  await ui.choose('funding-source', `visa-domain:financingSource.${source}`)
  await ui.go('/finance?step=personal')
  await ui.fill('finance:personal.bankName', 'Test Bank')
  if (source === 'mixed') {
    await ui.go('/sponsors')
    await ui.click('sponsors:empty.action')
    await ui.fill('sponsors:fields.firstName', 'Test')
    await ui.fill('sponsors:fields.lastName', 'Sponsor')
    await ui.choose(
      'sponsor-relationship',
      'visa-domain:sponsorRelationship.parent'
    )
  }

  await ui.go('/documents')
  const before = await ui.text()
  await ui.go('/employment')
  await ui.choose('employment-status', `visa-domain:employmentStatus.${status}`)
  await ui.choose(
    'employment-occupation',
    `visa-domain:occupationCode.${occupation}`
  )
  await ui.go('/documents')
  await check(
    'the checklist follows the occupation',
    async () => (await ui.text()) !== before
  )

  await ui.page.evaluate(() => {
    document.querySelector('main h3 button').click()
  })
  await ui.choose('panel-status', 'visa-domain:documentStatus.ready')
  await shot(ui, occupation)

  const file = await ui.exported()
  const saved = JSON.parse(file)
  await check('everything entered is in the backup', () => {
    const { trip, employment, financing } = saved.application
    const facts = [
      saved.application.destinationCountry,
      saved.applicant.lastName,
      saved.applicant.passport.expiryDate,
      trip.entryDate,
      trip.exitDate,
      trip.route[0]?.country,
      trip.transportReservations[0]?.arrivalCity,
      trip.accommodationReservations[0]?.name,
      employment.employmentStatus,
      employment.occupationCode,
      financing.source,
      financing.bankName,
      saved.sponsors.length,
      saved.documents.filter((d) => d.status === 'ready').length,
    ].join()
    const expected = [
      'DE',
      'Applicant',
      '2034-12-31',
      '2027-05-01',
      '2027-05-08',
      'DE',
      'Berlin',
      'Test Hotel',
      status,
      occupation,
      source,
      'Test Bank',
      source === 'mixed' ? 1 : 0,
      1,
    ].join()
    return facts === expected || `${facts} ≠ ${expected}`
  })

  await ui.reload()
  await check('a reload loses nothing', async () =>
    sameBackup(file, await ui.exported())
  )
  await check('every address opens directly', () => sweep(ui))
  if (viewport) {
    await ui.page.reload(`${origin}/review/print`)
    await ui.heading()
    await shot(ui, `${occupation}-print`)
    await check('the print page is readable on a phone', async () => {
      const width = await ui.page.evaluate(() =>
        Math.min(
          ...[...document.querySelectorAll('.print-fact > dd')].map(
            (value) => value.getBoundingClientRect().width
          )
        )
      )
      return width >= 200 || `values are ${width}px wide`
    })
  }
  await ui.page.reload(`${origin}/documents`)
  await ui.heading()
  const checklist = await ui.text()

  const other = await open(browser, origin, { locale, viewport })
  await other.go(SETTINGS)
  await other.import(file)
  await other.reload()
  await check('an empty profile restores the same dossier', async () =>
    sameBackup(file, await other.exported())
  )
  await other.go('/documents')
  await check('…with the same checklist', async () => {
    const [mine, theirs] = [checklist, await other.text()].map((text) =>
      text.split('\n')
    )
    const at = mine.findIndex((line, index) => line !== theirs[index])
    return (
      (at < 0 && mine.length === theirs.length) ||
      `"${mine[at]}" ≠ "${theirs[at]}"`
    )
  })
  await check('no console error, no foreign request', () => {
    const first = quiet(ui)
    return first === true ? quiet(other) : first
  })
  await ui.go('/dashboard')
  await check('the page stays put: only the content scrolls', () =>
    ui.page.evaluate(() => {
      const { scrollWidth, scrollHeight } = document.documentElement
      const size = `${scrollWidth}x${scrollHeight}`
      const fits =
        scrollWidth <= window.innerWidth && scrollHeight <= window.innerHeight
      return fits || `the document is ${size}`
    })
  )
  await check(
    'the dashboard fits a 1024px window without blank cards',
    async () => {
      if (!viewport) await ui.page.setViewport(1024, 900)
      await ui.page.settle(800)
      return ui.page.evaluate(() => {
        const main = document.querySelector('main')
        const sideways = main.scrollWidth - main.clientWidth
        const blank = [
          ...main.querySelectorAll('.flex-col > [data-slot=card]'),
        ].map((card) =>
          Math.round(
            card.getBoundingClientRect().bottom -
              card.lastElementChild.getBoundingClientRect().bottom
          )
        )
        return (
          (sideways <= 0 && blank.length > 0 && Math.max(...blank) < 60) ||
          `sideways: ${sideways}, blank: ${blank}`
        )
      })
    }
  )
  await check('the trip card has room for its values', () =>
    ui.page.evaluate(() => {
      const widths = [
        ...document.querySelectorAll('[data-slot=data-list-item] dd'),
      ].map((value) => Math.round(value.getBoundingClientRect().width))
      return (
        (widths.length > 0 && Math.min(...widths) >= 100) || `widths: ${widths}`
      )
    })
  )
  await other.close()
  await ui.close()
}

const SCENARIOS = {
  ...Object.fromEntries(Object.keys(OCCUPATIONS).map((o) => [o, journey(o)])),

  /** The launch blocker: one trip date in a new dossier took the page down. */
  'first-date': async (browser, origin, { check }, shot) => {
    const ui = await open(browser, origin)
    await createDossier(ui)
    await ui.go('/trip')
    await ui.fill('trip:dates.entryDate', '2027-05-01')
    await ui.page.settle(300)
    await shot(ui, 'first-date')
    await check('the Trip page survives its first date', async () => {
      const value = await ui.page.evaluate(
        (x) =>
          window.__qa.field(x)?.value ?? document.body.innerText.slice(0, 120),
        ui.t('trip:dates.entryDate')
      )
      return value === '2027-05-01' || value
    })
    await ui.fill('trip:dates.exitDate', '2027-05-08')
    // The browser only asks someone who has touched the page.
    await ui.page.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Shift',
    })
    await ui.page.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'Shift',
    })
    await ui.fill('trip:dates.exitDate', '2027-05-09')
    await check('reloading over an unsaved edit asks first', async () => {
      ui.prompts.leave = false
      await ui.page.send('Page.reload')
      const until = Date.now() + 5000
      while (ui.prompts.seen === 0 && Date.now() < until) {
        await new Promise((r) => setTimeout(r, 50))
      }
      ui.prompts.leave = true
      if (ui.prompts.seen !== 1) return `asked ${ui.prompts.seen} times`
      return true
    })
    await ui.reload()
    await check('and staying saves it', async () => {
      await ui.page.settle(500)
      const value = await ui.page.evaluate(
        (x) => window.__qa.field(x)?.value,
        ui.t('trip:dates.exitDate')
      )
      return value === '2027-05-09' || `exit date is "${value}"`
    })
    await check('the first date is still there after a reload', async () => {
      await ui.page.settle(500)
      return ui.page.evaluate(
        (x) => window.__qa.field(x)?.value === '2027-05-01',
        ui.t('trip:dates.entryDate')
      )
    })
    await check('no console error, no foreign request', () => quiet(ui))
    await ui.close()
  },

  /** One record holding the wrong kind of value, beside a good one. */
  'unreadable-record': async (browser, origin, { check }) => {
    const ui = await open(browser, origin, { locale: 'en' })
    await createDossier(ui)
    await ui.go('/applicant')
    await ui.fill('applicant:fields.lastName', 'Applicant')
    await ui.page.settle(AUTOSAVED)
    await ui.page.evaluate(
      () =>
        new Promise((done, fail) => {
          const opening = indexedDB.open('visaflow')
          opening.onerror = () => fail(opening.error)
          opening.onsuccess = () => {
            const tx = opening.result.transaction('dossiers', 'readwrite')
            const store = tx.objectStore('dossiers')
            const all = store.getAll()
            all.onsuccess = () => {
              for (const [index, damage] of [
                { documents: {} },
                { documents: [null] },
                { documents: [{ id: 'd1', status: 'ready' }] },
                { sponsors: {} },
              ].entries()) {
                const copy = structuredClone(all.result[0])
                copy.id = `damaged-${index}`
                Object.assign(copy.payload, damage)
                store.put(copy)
              }
            }
            tx.oncomplete = () => {
              opening.result.close()
              done(true)
            }
          }
        })
    )
    await ui.page.reload()
    await check('every page still opens the good dossier', () => sweep(ui))
    await ui.go('/dossiers')
    await check('the damaged ones are listed, not hidden', async () => {
      const found =
        (await ui.text()).split(ui.t('workspace:card.unreadable')).length - 1
      return found === 4 || `${found} listed`
    })
    await check('no console error, no foreign request', () => quiet(ui))
    await ui.close()
  },

  /** What 1.1.0 left in people's browsers after that crash. */
  'damaged-record': async (browser, origin, { check }) => {
    const ui = await open(browser, origin)
    await createDossier(ui)
    await ui.go('/applicant')
    await ui.fill('applicant:fields.lastName', 'Applicant')
    await ui.page.settle(AUTOSAVED)
    await ui.page.evaluate(
      () =>
        new Promise((done, fail) => {
          const opening = indexedDB.open('visaflow')
          opening.onerror = () => fail(opening.error)
          opening.onsuccess = () => {
            const tx = opening.result.transaction('dossiers', 'readwrite')
            const store = tx.objectStore('dossiers')
            const all = store.getAll()
            all.onsuccess = () => {
              const record = all.result[0]
              record.payload.application.trip = { entryDate: '2027-05-01' }
              store.put(record)
            }
            tx.oncomplete = () => {
              opening.result.close()
              done(true)
            }
          }
        })
    )
    await ui.page.reload()
    await check('every page opens it', () => sweep(ui))
    await check('nothing recorded was dropped', async () => {
      const { applicant, application } = JSON.parse(await ui.exported())
      return (
        applicant.lastName === 'Applicant' &&
        application.trip.entryDate === '2027-05-01'
      )
    })
    await check('no console error, no foreign request', () => quiet(ui))
    await ui.close()
  },

  'empty-and-unfinished': async (browser, origin, { check }) => {
    const none = await open(browser, origin)
    await check('every page opens with no dossier at all', () => sweep(none))
    await none.close()

    const ui = await open(browser, origin, { locale: 'en' })
    await createDossier(ui)
    await check('every page opens an empty dossier', () => sweep(ui))
    await ui.go('/finance')
    await ui.choose('funding-source', 'visa-domain:financingSource.sponsor')
    const file = await ui.exported()
    const other = await open(browser, origin, { locale: 'en' })
    await other.go(SETTINGS)
    await other.import(file)
    await other.reload()
    await check('an unfinished backup restores whole', async () =>
      sameBackup(file, await other.exported())
    )
    await check('no console error, no foreign request', () => quiet(other))
    await other.close()
    await ui.close()
  },

  site: async (browser, origin, { check }, shot) => {
    const ui = await open(browser, origin, { viewport: [390, 844] })
    await ui.page.reload(`${origin}/no-such-page`)
    await check(
      'an unknown address says so',
      async () =>
        (await ui.heading()) === ui.t('common:errorPages.notFound.title')
    )
    await shot(ui, 'not-found')
    await check('no console error, no foreign request', () => quiet(ui))
    await ui.close()

    const page = await fetch(`${origin}/trip`)
    const html = await page.text()
    await check(
      'a deep link is answered with the app',
      () => page.status === 200 && html.includes('id="root"')
    )
    for (const name of [
      'content-security-policy',
      'x-content-type-options',
      'x-frame-options',
      'referrer-policy',
      'permissions-policy',
      'strict-transport-security',
    ]) {
      await check(`header ${name}`, () => page.headers.has(name))
    }
    await check('the page itself is never cached', () =>
      /max-age=0|no-cache/.test(page.headers.get('cache-control') ?? '')
    )
    const asset = await fetch(
      new URL(/src="(\/assets\/[^"]+)"/.exec(html)[1], origin)
    )
    await check('hashed files are cached for good', () =>
      /immutable/.test(asset.headers.get('cache-control') ?? '')
    )
  },
}

// ------------------------------------------------------------------------- run

const names = option('only')?.split(',') ?? Object.keys(SCENARIOS)
const local = option('url')
  ? null
  : await serve(resolve(option('dist') ?? join(root, 'dist')))
const origin = local?.origin ?? new URL(option('url')).origin
const shots = option('shots')
const shot = async (ui, name) => {
  if (shots) await ui.page.screenshot(join(shots, `${name}.png`))
}

const chrome = await launchChrome()
const browser = await connect(chrome.wsUrl)
let failed = 0
try {
  await Promise.all(
    names.map(async (name) => {
      const list = createChecklist()
      list.setCell(name)
      const startedAt = Date.now()
      await SCENARIOS[name](browser, origin, list, shot).catch((err) =>
        list.check('ran to the end', () => {
          throw err
        })
      )
      failed += list.failures.length
      console.log(
        `${list.report()}\n(${name}: ${((Date.now() - startedAt) / 1000).toFixed(1)}s)\n`
      )
    })
  )
} finally {
  await browser.close()
  await chrome.close()
  local?.server.close()
}
console.log(
  failed ? `SMOKE FAILED: ${failed} at ${origin}` : `SMOKE OK at ${origin}`
)
process.exit(failed ? 1 : 0)
