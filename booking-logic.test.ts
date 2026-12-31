import test from 'node:test';
import assert from 'node:assert/strict';
import BookingLogic from './booking-logic.js';

test('isConfiguredApiUrl rejects placeholder and invalid URLs, accepts HTTPS GAS URL', () => {
  assert.equal(BookingLogic.isConfiguredApiUrl('YOUR_APPS_SCRIPT_EXEC_URL'), false);
  assert.equal(BookingLogic.isConfiguredApiUrl(''), false);
  assert.equal(BookingLogic.isConfiguredApiUrl('javascript:alert(1)'), false);
  assert.equal(
    BookingLogic.isConfiguredApiUrl('https://script.google.com/macros/s/AKfycb123/exec'),
    true
  );
});

test('buildGasRequest enforces strict CORS rules on POST and GET', () => {
  const postReq = BookingLogic.buildGasRequest(
    'https://script.google.com/macros/s/test/exec',
    'book',
    { serviceId: 'SV1', staffId: 'S1' },
    'POST'
  );
  assert.equal(postReq.init.method, 'POST');
  assert.equal(postReq.init.redirect, 'follow');
  assert.deepEqual(postReq.init.headers, { 'Content-Type': 'text/plain;charset=utf-8' });
  assert.equal(postReq.init.headers['Content-Type']?.includes('application/json'), false);
  assert.deepEqual(JSON.parse(postReq.init.body), {
    action: 'book',
    serviceId: 'SV1',
    staffId: 'S1',
  });

  const getReq = BookingLogic.buildGasRequest(
    'https://script.google.com/macros/s/test/exec',
    'init',
    { staffId: 'S1' },
    'GET'
  );
  assert.equal(getReq.init.method, 'GET');
  assert.equal(getReq.init.redirect, 'follow');
  assert.equal(getReq.init.headers, undefined);
  assert.ok(getReq.url.includes('action=init'));
  assert.ok(getReq.url.includes('staffId=S1'));
});

test('parseGasEnvelope handles HTTP errors and { ok: false } errors cleanly', () => {
  assert.deepEqual(BookingLogic.parseGasEnvelope(false, 500, null), {
    ok: false,
    error: 'Request failed (HTTP 500). Please try again.',
  });
  assert.deepEqual(BookingLogic.parseGasEnvelope(true, 200, { ok: false, error: 'Slot taken' }), {
    ok: false,
    error: 'Slot taken',
  });
  assert.deepEqual(BookingLogic.parseGasEnvelope(true, 200, { ok: true, data: { id: 'B1' } }), {
    ok: true,
    data: { id: 'B1' },
  });
});

test('validateHexColor and validateSafeUrl block unsafe values', () => {
  assert.equal(BookingLogic.validateHexColor('#a1b2c3', '#895120'), '#a1b2c3');
  assert.equal(BookingLogic.validateHexColor('red; background:url(x)', '#895120'), '#895120');

  assert.equal(
    BookingLogic.validateSafeUrl('javascript:alert(1)', { allowedHosts: ['calendar.google.com'] }),
    ''
  );
  assert.equal(
    BookingLogic.validateSafeUrl('https://evil.example/calendar/embed', {
      allowedHosts: ['calendar.google.com'],
      requiredPathPrefix: '/calendar/embed',
    }),
    ''
  );
  assert.equal(
    BookingLogic.validateSafeUrl('https://calendar.google.com/calendar/embed?src=test', {
      allowedHosts: ['calendar.google.com'],
      requiredPathPrefix: '/calendar/embed',
    }),
    'https://calendar.google.com/calendar/embed?src=test'
  );
});

test('generatePreviewSlots respects lead time, buffer, booked overlap, and scheduleMode', () => {
  // Wednesday 2026-07-08 08:00 local time
  const now = new Date(2026, 6, 8, 8, 0, 0, 0);
  const service = { serviceId: 'SV1', durationMins: 60, bufferMins: 15, staffIds: ['S1'] };
  const staffFixed = { staffId: 'S1', name: 'Carrie Mills', scheduleMode: 'FIXED' };
  const staffOpen = { staffId: 'S2', name: 'Amber Fultz', scheduleMode: 'OPEN_EVENT' };
  const config = { leadTimeHours: 2, maxDaysAhead: 60, slotIntervalMins: 30 };

  const booked = [
    {
      staffId: 'S1',
      startIso: new Date(2026, 6, 8, 11, 0, 0, 0).toISOString(),
      endIso: new Date(2026, 6, 8, 12, 0, 0, 0).toISOString(),
      bufferMins: 15,
      status: 'CONFIRMED',
    },
  ];

  const fixedSlots = BookingLogic.generatePreviewSlots({
    dateStr: '2026-07-08',
    service,
    staff: staffFixed,
    config,
    bookedIntervals: booked,
    now,
  });

  // 8:00 + 2h lead time => 9:00/9:30 excluded; 10:00 + 60m + 15m buffer = 11:15 overlaps 11:00 booking -> excluded!
  // First available slot after 12:00 + 15m buffer (12:15) on 30-min interval is 12:30 PM
  assert.equal(fixedSlots[0]?.label, '12:30 PM');
  assert.ok(!fixedSlots.some(s => s.label === '10:00 AM' || s.label === '11:00 AM' || s.label === '11:30 AM'));

  // Monday for OPEN_EVENT should have no open windows
  const mondayOpenSlots = BookingLogic.generatePreviewSlots({
    dateStr: '2026-07-13',
    service,
    staff: staffOpen,
    config,
    bookedIntervals: [],
    now,
  });
  assert.equal(mondayOpenSlots.length, 0);
});

test('validateClientInfo validates clientName, clientEmail, and clientPhone', () => {
  const fail = BookingLogic.validateClientInfo({ clientName: '', clientEmail: 'bad', clientPhone: '123' });
  assert.equal(fail.valid, false);
  assert.ok(fail.errors.clientName);
  assert.ok(fail.errors.clientEmail);
  assert.ok(fail.errors.clientPhone);

  const pass = BookingLogic.validateClientInfo({
    clientName: 'Jane Doe',
    clientEmail: 'jane@example.com',
    clientPhone: '260-555-0199',
  });
  assert.equal(pass.valid, true);
  assert.deepEqual(pass.errors, {});
});

test('validateWaiverSubmission enforces TEXT, CHECKBOX, YES_NO keyed by field.title and signature', () => {
  const fields = [
    { order: 1, title: 'Retinoids & Actives', body: 'Used retinoids recently?', type: 'YES_NO', required: true },
    { order: 2, title: 'Health & Allergies', body: 'List allergies or None', type: 'TEXT', required: true },
    { order: 3, title: 'Cancellation Policy', body: 'I agree', type: 'CHECKBOX', required: true },
  ];

  const fail = BookingLogic.validateWaiverSubmission(fields, {}, { signerName: '', hasStroke: false });
  assert.equal(fail.valid, false);
  assert.ok(fail.errors['Retinoids & Actives']);
  assert.ok(fail.errors['Health & Allergies']);
  assert.ok(fail.errors['Cancellation Policy']);
  assert.ok(fail.errors.signerName);
  assert.ok(fail.errors.signature);

  const pass = BookingLogic.validateWaiverSubmission(
    fields,
    { 'Retinoids & Actives': 'NO', 'Health & Allergies': 'None', 'Cancellation Policy': true },
    { signerName: 'Jane Doe', hasStroke: true, signatureDataUrl: 'data:image/png;base64,abc' }
  );
  assert.equal(pass.valid, true);
  assert.deepEqual(pass.errors, {});
});

test('computeCancellationPolicy classifies free, under-24h, and within-1h windows', () => {
  const now = new Date('2026-07-10T12:00:00Z');
  assert.equal(
    BookingLogic.computeCancellationPolicy('2026-07-12T12:00:00Z', now).tier,
    'FREE'
  );
  assert.equal(
    BookingLogic.computeCancellationPolicy('2026-07-11T04:00:00Z', now).tier,
    'UNDER_24_HOURS'
  );
  assert.equal(
    BookingLogic.computeCancellationPolicy('2026-07-10T12:30:00Z', now).tier,
    'WITHIN_ONE_HOUR'
  );
});

test('validateNewClientIntake and computeIntakeProgress validate all 4 sections', () => {
  const emptyCheck = BookingLogic.validateNewClientIntake({});
  assert.equal(emptyCheck.valid, false);
  assert.ok(emptyCheck.errors.clientName);
  assert.ok(emptyCheck.errors.dateOfBirth);
  assert.ok(emptyCheck.errors.emergencyContactName);
  assert.ok(emptyCheck.errors.skinType);
  assert.ok(emptyCheck.errors.skinConcerns);
  assert.ok(emptyCheck.errors.recentActives);
  assert.ok(emptyCheck.errors.consentConfirmed);
  assert.ok(emptyCheck.errors.signature);

  const emptyProgress = BookingLogic.computeIntakeProgress({});
  assert.equal(emptyProgress.completedCount, 0);
  assert.equal(emptyProgress.totalCount, 4);

  const completePayload = {
    clientName: 'Jane Doe',
    clientEmail: 'jane@example.com',
    clientPhone: '260-555-0199',
    dateOfBirth: '1992-05-14',
    emergencyContactName: 'Alex Doe',
    emergencyContactPhone: '260-555-0144',
    skinType: 'Combination',
    skinConcerns: ['Dehydration', 'Texture & pores'],
    allergies: 'None',
    medications: 'None',
    recentActives: 'NO',
    pregnantOrNursing: 'NO',
    recentProcedures: 'NO',
    medicalContraindications: 'NO',
    consentConfirmed: true,
    policyConfirmed: true,
    signerName: 'Jane Doe',
    hasSignatureStroke: true,
    signatureDataUrl: 'data:image/png;base64,abc',
  };

  const passCheck = BookingLogic.validateNewClientIntake(completePayload);
  assert.equal(passCheck.valid, true);
  assert.deepEqual(passCheck.errors, {});

  const fullProgress = BookingLogic.computeIntakeProgress(completePayload);
  assert.equal(fullProgress.completedCount, 4);
});

