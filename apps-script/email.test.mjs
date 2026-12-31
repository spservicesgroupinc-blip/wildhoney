// Run with node --test apps-script/email.test.mjs. No network or Google account required.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const script = readFileSync(new URL('./Code.gs', import.meta.url), 'utf8')
const client = { clientName: 'Sam Jones', clientEmail: 'sam@example.org', clientPhone: '2605550100' }
const startIso = '2030-07-10T16:00:00Z'
const signed = { signerName: client.clientName, signatureDataUrl: 'data:image/png;base64,' + 'a'.repeat(110) }
const intake = { ...client, ...signed, dateOfBirth: '1990-05-21', skinType: 'Dry',
  emergencyContactName: 'Private', emergencyContactPhone: '2605550123',
  consentConfirmed: true, policyConfirmed: true, allergies: 'sensitive-answer' }

function setup() {
  const messages = [], tables = {}
  let flushed = false
  const app = {
    MailApp: { sendEmail(m) { messages.push({ ...m, flushed }) } },
    SpreadsheetApp: { getActiveSpreadsheet: () => ({}), flush() { flushed = true } },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: { getUuid: () => '12345678-abcd', formatDate: d => d.toISOString() },
    console: { error() {} },
  }
  runInNewContext(script, app)
  app.ensureSheetWithHeaders_ = (_, key, headers) => {
    const data = tables[key] ??= [headers]
    return {
      appendRow(row) { flushed = false; data.push(row) },
      getDataRange: () => ({ getValues: () => data }),
      getRange: (i, j) => ({ setValue(v) { flushed = false; data[i-1][j-1] = v } }),
    }
  }
  app.readConfig_ = () => ({ timezone: 'America/Indiana/Indianapolis' })
  app.readStaff_ = () => [{ staffId: 'S1', name: 'Carrie', active: true }]
  app.readServices_ = () => [{ serviceId: 'SV02', name: 'A & B <facial>', active: true,
    staffIds: ['S1'], durationMins: 60, requiresWaiver: true }]
  app.getStaffCalendar_ = () => ({ createEvent: () => ({ getId: () => 'event' }), getEventById: () => null })
  app.computeAvailableSlots_ = () => [{ startIso }]
  app.readWaiverFields_ = () => []
  app.saveSignatureToDrive_ = () => 'private-drive-link'
  return { app, messages, tables }
}

test('receipts follow saved records, use the correct recipient and omit private answers', () => {
  const { app, messages } = setup()
  assert.equal(app.handleSubmitIntake_(intake).emailSent, true)
  const booking = app.handleBook_({ ...client, startIso, staffId: 'S1', serviceId: 'SV02' })
  assert.equal(booking.emailSent, true)
  const { bookingId, cancelToken } = booking
  const waiver = { ...signed, bookingId, clientEmail: 'other@example.org', answers: { health: 'sensitive-answer' } }
  assert.equal(app.handleSubmitWaiver_(waiver).emailSent, true)
  assert.throws(() => app.handleSubmitWaiver_(waiver), /already on file/)
  assert.equal(app.handleCancel_({ bookingId, cancelToken }).emailSent, true)
  assert.throws(() => app.handleCancel_({ bookingId, cancelToken }), /already been cancelled/)
  assert.equal(messages.length, 4)
  for (const [i, m] of messages.entries()) {
    assert.equal(m.flushed, true)
    assert.equal(m.name, 'Wild Honey Spa')
    assert.equal(m.replyTo, 'WildHoneySpa@yahoo.com')
    assert.equal(m.to, client.clientEmail)
    assert.match(m.subject, [/intake form/, /confirmed/, /waiver/, /cancelled/][i])
    assert.match(m.htmlBody, /<table/)
    assert.match(m.body, /Hi Sam,/)
    assert.doesNotMatch(JSON.stringify(m), /sensitive-answer|private-drive-link|1990-05-21|data:image/)
  }
  assert.match(messages[1].htmlBody, /A &amp; B &lt;facial&gt;/)
  assert.match(messages[1].body, new RegExp('bookingId=' + bookingId))
})

test('no mail for rejected forms or failed signature saves', () => {
  const { app, messages } = setup()
  assert.throws(() => app.handleSubmitIntake_({ ...intake, clientEmail: 'a@b.com,c@d.com' }))
  assert.throws(() => app.handleSubmitWaiver_({ ...signed, bookingId: 'invalid' }))
  app.saveSignatureToDrive_ = () => { throw Error('Drive unavailable') }
  assert.throws(() => app.handleSubmitIntake_(intake))
  assert.equal(messages.length, 0)
})

test('mail failure leaves the saved intake intact', () => {
  const { app, tables } = setup()
  app.MailApp.sendEmail = () => { throw Error('quota') }
  assert.equal(app.handleSubmitIntake_(intake).emailSent, false)
  assert.equal(tables.ClientIntakes.length, 2)
})
