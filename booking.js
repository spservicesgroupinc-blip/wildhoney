(function () {
  'use strict';

  const Logic = window.BookingLogic;
  const root = document.getElementById('booking-app');
  if (!root || !Logic) return;

  const STORAGE_KEY = 'wh_recent_bookings_v1';

  // Wild Honey Spa preview seed data (used ONLY if BOOKING_API_URL is unconfigured)
  const PREVIEW_INIT = {
    config: {
      businessName: 'Wild Honey Spa',
      logoUrl: 'assets/logo-1.png',
      primaryColor: '#895120',
      timezone: 'America/Indiana/Indianapolis',
      leadTimeHours: 2,
      maxDaysAhead: 60,
      slotIntervalMins: 30,
      adminCalendarEmbedUrl: '',
    },
    staff: [
      { staffId: 'S1', name: 'Carrie Mills', scheduleMode: 'FIXED' },
      { staffId: 'S2', name: 'Amber Fultz', scheduleMode: 'OPEN_EVENT' },
    ],
    services: [
      { serviceId: 'SV1', name: 'Skincare Consultation', durationMins: 30, bufferMins: 10, price: 15, requiresWaiver: false, staffIds: ['S1', 'S2'] },
      { serviceId: 'SV2', name: 'Wild Honey Facial', durationMins: 90, bufferMins: 15, price: 185, requiresWaiver: true, staffIds: ['S1'] },
      { serviceId: 'SV3', name: 'Custom Facial', durationMins: 60, bufferMins: 15, price: 105, requiresWaiver: true, staffIds: ['S1', 'S2'] },
      { serviceId: 'SV4', name: 'Dermaplane Facial', durationMins: 60, bufferMins: 15, price: 105, requiresWaiver: true, staffIds: ['S1', 'S2'] },
      { serviceId: 'SV5', name: 'Face Microneedle', durationMins: 75, bufferMins: 15, price: 175, requiresWaiver: true, staffIds: ['S1'] },
      { serviceId: 'SV6', name: 'Brow Lamination', durationMins: 45, bufferMins: 10, price: 75, requiresWaiver: true, staffIds: ['S1', 'S2'] },
    ],
    waiverFields: [
      { order: 1, title: 'Health & Allergies', body: 'List any skin sensitivities, allergies, or medications we should know about.', type: 'TEXT', required: false },
      { order: 2, title: 'Retinoids or Exfoliants', body: 'Have you used prescription retinoids or had a peel in the past 7 days?', type: 'YES_NO', required: true },
      { order: 3, title: 'Cancellation Policy', body: 'I understand cancellations require 24 hours’ notice (50% under 24 hours, full charge within 1 hour).', type: 'CHECKBOX', required: true },
      { order: 4, title: 'Release of Liability', body: 'I confirm the information provided is accurate and consent to receive the booked treatment.', type: 'CHECKBOX', required: true },
    ],
  };

  function getApiUrl() {
    return (window.BOOKING_CONFIG && window.BOOKING_CONFIG.BOOKING_API_URL) || '';
  }

  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'className') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k === 'value' && (tag === 'textarea' || tag === 'input')) node.value = String(v);
        else if (k === 'dataset') {
          for (const [dk, dv] of Object.entries(v)) node.dataset[dk] = dv;
        } else if (k.startsWith('on') && typeof v === 'function') {
          node.addEventListener(k.slice(2).toLowerCase(), v);
        } else if (v === true) {
          node.setAttribute(k, '');
        } else {
          node.setAttribute(k, String(v));
        }
      }
    }
    for (const child of children) {
      if (child === undefined || child === null || child === false) continue;
      node.append(typeof child === 'string' ? document.createTextNode(child) : child);
    }
    return node;
  }

  function contrastInkForHex(hex) {
    const clean = hex.replace('#', '');
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return luminance > 0.62 ? '#231409' : '#fffbf4';
  }

  function formatFriendlyDate(dateStr) {
    const d = Logic.parseDateKey(dateStr);
    if (!d) return dateStr || '';
    return d.toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }

  function loadRecentBookings() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveRecentBookings(list) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, 12)));
    } catch {
      // Ignore storage quota / private mode restrictions
    }
  }

  // Strict CORS-compliant GAS API client with seamless preview fallback if URL is placeholder
  async function gasRequest(action, payload, method) {
    const apiUrl = getApiUrl();
    if (!Logic.isConfiguredApiUrl(apiUrl)) {
      return previewGasRequest(action, payload);
    }
    const spec = Logic.buildGasRequest(apiUrl, action, payload, method);
    let response;
    try {
      response = await fetch(spec.url, spec.init);
    } catch {
      return {
        ok: false,
        error: 'Unable to reach the booking service right now. Please check your connection and try again.',
      };
    }

    let json = null;
    try {
      const text = await response.text();
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return Logic.parseGasEnvelope(response.ok, response.status, json);
  }

  // Local preview engine (active only when BOOKING_API_URL === YOUR_APPS_SCRIPT_EXEC_URL)
  const previewStore = { bookings: [] };
  async function previewGasRequest(action, payload) {
    await new Promise(r => setTimeout(r, 120));
    if (action === 'init') {
      return { ok: true, data: PREVIEW_INIT };
    }
    if (action === 'slots') {
      const service = PREVIEW_INIT.services.find(s => s.serviceId === payload.serviceId);
      const staff = PREVIEW_INIT.staff.find(s => s.staffId === payload.staffId);
      const slots = Logic.generatePreviewSlots({
        dateStr: payload.date,
        service,
        staff,
        config: PREVIEW_INIT.config,
        bookedIntervals: previewStore.bookings,
        now: new Date(),
      });
      return {
        ok: true,
        data: {
          date: payload.date,
          timezone: PREVIEW_INIT.config.timezone,
          slots,
        },
      };
    }
    if (action === 'book') {
      const service = PREVIEW_INIT.services.find(s => s.serviceId === payload.serviceId);
      const staff = PREVIEW_INIT.staff.find(s => s.staffId === payload.staffId);
      if (!service || !staff) return { ok: false, error: 'Selected service or staff member was not found.' };
      const startMs = new Date(payload.startIso).getTime();
      const endIso = new Date(startMs + service.durationMins * 60000).toISOString();
      const bookingId = 'WH-' + Math.random().toString(36).slice(2, 8).toUpperCase();
      const cancelToken = 'CN-' + Math.random().toString(36).slice(2, 10).toUpperCase();
      const record = {
        bookingId,
        cancelToken,
        serviceId: service.serviceId,
        serviceName: service.name,
        staffId: staff.staffId,
        staffName: staff.name,
        startIso: payload.startIso,
        endIso,
        durationMins: service.durationMins,
        bufferMins: service.bufferMins,
        price: service.price,
        clientName: payload.clientName,
        clientEmail: payload.clientEmail,
        clientPhone: payload.clientPhone,
        waiverRequired: Boolean(service.requiresWaiver),
        waiverSigned: !service.requiresWaiver,
        status: 'CONFIRMED',
      };
      previewStore.bookings.push(record);
      return { ok: true, data: record };
    }
    if (action === 'submitWaiver') {
      const rec = previewStore.bookings.find(b => b.bookingId === payload.bookingId);
      if (!rec) return { ok: false, error: 'Booking reference not found.' };
      rec.waiverSigned = true;
      rec.signerName = payload.signerName;
      rec.waiverSignedAt = new Date().toISOString();
      return { ok: true, data: { bookingId: rec.bookingId, waiverSigned: true } };
    }
    if (action === 'cancel') {
      const rec = previewStore.bookings.find(
        b => b.bookingId.toLowerCase() === String(payload.bookingId || '').trim().toLowerCase()
      );
      if (!rec) return { ok: false, error: 'No booking found with that reference ID.' };
      rec.status = 'CANCELLED';
      return { ok: true, data: { bookingId: rec.bookingId, status: 'CANCELLED' } };
    }
    if (action === 'submitIntake') {
      const intakeId = 'IN-' + Math.random().toString(36).slice(2, 8).toUpperCase();
      return {
        ok: true,
        data: {
          intakeId,
          submittedAtIso: new Date().toISOString(),
          clientName: payload.clientName,
        },
      };
    }
    return { ok: false, error: 'Unsupported action: ' + action };
  }

  const SKIN_TYPES = ['Dry', 'Oily', 'Combination', 'Normal', 'Sensitive'];
  const SKIN_CONCERNS = [
    'Acne / Breakouts',
    'Fine lines & aging',
    'Hyperpigmentation',
    'Redness / Rosacea',
    'Dehydration',
    'Texture & pores',
    'Ingrown hairs',
    'General maintenance',
  ];

  function createEmptyIntake() {
    return {
      bookingId: '',
      clientName: '',
      clientEmail: '',
      clientPhone: '',
      dateOfBirth: '',
      emergencyContactName: '',
      emergencyContactPhone: '',
      skinType: '',
      skinConcerns: [],
      currentRoutine: '',
      allergies: '',
      medications: '',
      recentActives: '',
      pregnantOrNursing: '',
      recentProcedures: '',
      medicalContraindications: '',
      clinicalNotes: '',
      consentConfirmed: false,
      policyConfirmed: false,
      signerName: '',
      signerEdited: false,
      signatureDataUrl: '',
      hasSignatureStroke: false,
    };
  }

  // Application state
  const state = {
    tab: 'book', // 'book' | 'intake' | 'cancel' | 'schedule'
    initLoading: true,
    initError: '',
    isPreview: !Logic.isConfiguredApiUrl(getApiUrl()),
    config: null,
    staff: [],
    services: [],
    waiverFields: [],

    // Booking flow state
    step: 1, // 1: service, 2: time, 3: details, 4: waiver, 5: confirmed
    serviceQuery: '',
    selectedServiceId: '',
    selectedStaffId: '',
    selectedDate: '',
    slotsLoading: false,
    slotsError: '',
    slotsRequestSeq: 0,
    slots: [],
    selectedSlot: null,

    // Client details
    clientName: '',
    clientEmail: '',
    clientPhone: '',
    clientErrors: {},
    bookingSubmitting: false,
    bookingError: '',
    createdBooking: null,

    // Waiver state
    waiverAnswers: {},
    signerName: '',
    signatureDataUrl: '',
    hasSignatureStroke: false,
    waiverErrors: {},
    waiverSubmitting: false,
    waiverError: '',
    waiverCompleted: false,

    // Self-cancellation state
    cancelBookingId: '',
    cancelToken: '',
    cancelEmail: '',
    cancelReason: '',
    cancelConfirmOpen: false,
    cancelSubmitting: false,
    cancelError: '',
    cancelSuccess: '',

    // Staff schedule slot checker state
    scheduleStaffId: '',
    scheduleServiceId: '',
    scheduleDate: '',
    scheduleSlotsLoading: false,
    scheduleSlotsError: '',
    scheduleSlots: [],

    // New Client Intake state
    intake: createEmptyIntake(),
    intakeErrors: {},
    intakeSubmitting: false,
    intakeError: '',
    intakeSubmitted: null,

    recentBookings: loadRecentBookings(),
    copiedCode: false,
  };

  function getTodayDateStr() {
    return Logic.formatDateKey(new Date());
  }

  function getDefaultFutureDateStr() {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    if (d.getDay() === 0) d.setDate(d.getDate() + 1); // Skip Sunday by default
    return Logic.formatDateKey(d);
  }

  function getMaxDateStr() {
    const days = Number(state.config && state.config.maxDaysAhead) || 60;
    const d = new Date();
    d.setDate(d.getDate() + days);
    return Logic.formatDateKey(d);
  }

  function getSelectedService() {
    return state.services.find(s => s.serviceId === state.selectedServiceId) || null;
  }

  function getSelectedStaff() {
    return state.staff.find(s => s.staffId === state.selectedStaffId) || null;
  }

  function applyWhiteLabelTheme() {
    const section = document.getElementById('booking');
    if (!section || !state.config) return;
    const safeColor = Logic.validateHexColor(state.config.primaryColor, '#895120');
    section.style.setProperty('--booking-accent', safeColor);
    section.style.setProperty('--booking-accent-ink', contrastInkForHex(safeColor));
  }

  async function loadInit() {
    state.initLoading = true;
    state.initError = '';
    state.isPreview = !Logic.isConfiguredApiUrl(getApiUrl());
    render();

    const res = await gasRequest('init', null, 'GET');
    state.initLoading = false;
    if (!res.ok || !res.data) {
      state.initError = res.error || 'Could not load booking configuration.';
      render();
      return;
    }

    const data = res.data;
    state.config = data.config || {};
    state.staff = Array.isArray(data.staff) ? data.staff : [];
    state.services = Array.isArray(data.services) ? data.services : [];
    state.waiverFields = Array.isArray(data.waiverFields)
      ? data.waiverFields.slice().sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0))
      : [];

    applyWhiteLabelTheme();

    if (!state.selectedDate) state.selectedDate = getDefaultFutureDateStr();
    if (!state.scheduleDate) state.scheduleDate = getDefaultFutureDateStr();
    if (state.staff.length && !state.scheduleStaffId) state.scheduleStaffId = state.staff[0].staffId;
    if (state.services.length && !state.scheduleServiceId) state.scheduleServiceId = state.services[0].serviceId;

    // Handle deep links (?intake=1, ?intake=BOOKING_ID, ?cancel=TOKEN&bookingId=ID)
    const params = new URLSearchParams(window.location.search);
    const intakeParam = params.get('intake') || '';
    const cancelParam = params.get('cancel') || params.get('token') || '';
    const bookingIdParam = params.get('bookingId') || params.get('id') || '';
    const emailParam = params.get('email') || '';
    if (intakeParam) {
      state.tab = 'intake';
      if (intakeParam !== '1' && intakeParam !== 'true') {
        state.intake.bookingId = intakeParam;
      } else if (bookingIdParam) {
        state.intake.bookingId = bookingIdParam;
      }
      if (emailParam) state.intake.clientEmail = emailParam;
    } else if (cancelParam || bookingIdParam) {
      state.tab = 'cancel';
      state.cancelBookingId = bookingIdParam;
      state.cancelToken = cancelParam;
      state.cancelEmail = emailParam;
    }

    render();
    if (state.tab === 'schedule') {
      loadScheduleSlots();
    }
  }

  async function loadSlots() {
    const service = getSelectedService();
    const staff = getSelectedStaff();
    if (!service || !staff || !state.selectedDate) return;

    const reqId = ++state.slotsRequestSeq;
    state.slotsLoading = true;
    state.slotsError = '';
    state.selectedSlot = null;
    render();

    const res = await gasRequest(
      'slots',
      {
        staffId: staff.staffId,
        serviceId: service.serviceId,
        date: state.selectedDate,
      },
      'GET'
    );

    if (reqId !== state.slotsRequestSeq) return; // Guard against stale responses
    state.slotsLoading = false;
    if (!res.ok) {
      state.slots = [];
      state.slotsError = res.error || 'Could not load available times.';
      render();
      return;
    }

    const rawSlots = Array.isArray(res.data && res.data.slots)
      ? res.data.slots
      : Array.isArray(res.data)
      ? res.data
      : [];
    state.slots = rawSlots;
    render();
  }

  async function loadScheduleSlots() {
    if (!state.scheduleStaffId || !state.scheduleServiceId || !state.scheduleDate) return;
    state.scheduleSlotsLoading = true;
    state.scheduleSlotsError = '';
    render();

    const res = await gasRequest(
      'slots',
      {
        staffId: state.scheduleStaffId,
        serviceId: state.scheduleServiceId,
        date: state.scheduleDate,
      },
      'GET'
    );

    state.scheduleSlotsLoading = false;
    if (!res.ok) {
      state.scheduleSlots = [];
      state.scheduleSlotsError = res.error || 'Could not fetch schedule availability.';
      render();
      return;
    }
    state.scheduleSlots = Array.isArray(res.data && res.data.slots) ? res.data.slots : [];
    render();
  }

  function selectService(serviceId, advance) {
    state.selectedServiceId = serviceId;
    const service = getSelectedService();
    const eligible = Logic.getEligibleStaffForService(service, state.staff);
    if (!eligible.some(s => s.staffId === state.selectedStaffId)) {
      state.selectedStaffId = eligible[0] ? eligible[0].staffId : '';
    }
    state.selectedSlot = null;
    if (advance) {
      state.step = 2;
      loadSlots();
    } else {
      render();
    }
  }

  async function submitBooking() {
    if (state.bookingSubmitting) return;
    const validation = Logic.validateClientInfo({
      clientName: state.clientName,
      clientEmail: state.clientEmail,
      clientPhone: state.clientPhone,
    });
    state.clientErrors = validation.errors;
    if (!validation.valid) {
      render();
      const firstInvalid = root.querySelector('[aria-invalid="true"]');
      if (firstInvalid) firstInvalid.focus();
      return;
    }

    const service = getSelectedService();
    const staff = getSelectedStaff();
    if (!service || !staff || !state.selectedSlot) {
      state.bookingError = 'Please select a service and an available time slot first.';
      render();
      return;
    }

    state.bookingSubmitting = true;
    state.bookingError = '';
    render();

    const res = await gasRequest(
      'book',
      {
        staffId: staff.staffId,
        serviceId: service.serviceId,
        startIso: state.selectedSlot.startIso,
        clientName: state.clientName.trim(),
        clientEmail: state.clientEmail.trim(),
        clientPhone: state.clientPhone.trim(),
      },
      'POST'
    );

    state.bookingSubmitting = false;
    if (!res.ok || !res.data) {
      state.bookingError = res.error || 'We could not hold this slot. Please try another time.';
      render();
      return;
    }

    const data = res.data;
    const bookingId = data.bookingId || data.id || '';
    const cancelToken = data.cancelToken || data.token || '';
    const waiverRequired =
      typeof data.waiverRequired === 'boolean' ? data.waiverRequired : Boolean(service.requiresWaiver);

    state.createdBooking = {
      bookingId,
      cancelToken,
      serviceId: service.serviceId,
      serviceName: data.serviceName || service.name,
      staffId: staff.staffId,
      staffName: data.staffName || staff.name,
      startIso: data.startIso || state.selectedSlot.startIso,
      endIso: data.endIso || state.selectedSlot.endIso,
      slotLabel: state.selectedSlot.label,
      date: state.selectedDate,
      price: service.price,
      durationMins: service.durationMins,
      clientName: state.clientName.trim(),
      clientEmail: state.clientEmail.trim(),
      clientPhone: state.clientPhone.trim(),
      waiverRequired,
      waiverSigned: !waiverRequired,
      status: 'CONFIRMED',
    };

    state.recentBookings = [
      state.createdBooking,
      ...state.recentBookings.filter(b => b.bookingId !== bookingId),
    ];
    saveRecentBookings(state.recentBookings);

    if (waiverRequired && state.waiverFields.length > 0) {
      state.signerName = state.clientName.trim();
      state.waiverAnswers = {};
      state.waiverErrors = {};
      state.waiverError = '';
      state.hasSignatureStroke = false;
      state.signatureDataUrl = '';
      state.step = 4;
    } else {
      state.waiverCompleted = false;
      state.step = 5;
    }
    render();
  }

  async function submitWaiver() {
    if (state.waiverSubmitting || !state.createdBooking) return;

    const validation = Logic.validateWaiverSubmission(
      state.waiverFields,
      state.waiverAnswers,
      {
        signerName: state.signerName,
        hasStroke: state.hasSignatureStroke,
        signatureDataUrl: state.signatureDataUrl,
      }
    );
    state.waiverErrors = validation.errors;
    if (!validation.valid) {
      render();
      const firstErr = root.querySelector('.bk-err');
      if (firstErr) firstErr.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    // Build answers keyed cleanly by field.title per GAS contract
    const payloadAnswers = {};
    for (const field of state.waiverFields) {
      const key = String(field.title || '');
      if (!key) continue;
      if (field.type === 'CHECKBOX') {
        payloadAnswers[key] = Boolean(state.waiverAnswers[key]);
      } else {
        payloadAnswers[key] = state.waiverAnswers[key] !== undefined ? state.waiverAnswers[key] : '';
      }
    }

    state.waiverSubmitting = true;
    state.waiverError = '';
    render();

    const res = await gasRequest(
      'submitWaiver',
      {
        bookingId: state.createdBooking.bookingId,
        signerName: state.signerName.trim(),
        answers: payloadAnswers,
        signatureDataUrl: state.signatureDataUrl,
      },
      'POST'
    );

    state.waiverSubmitting = false;
    if (!res.ok) {
      state.waiverError =
        res.error || 'Could not save your waiver right now. Your appointment is held — please retry.';
      render();
      return;
    }

    state.waiverCompleted = true;
    state.createdBooking.waiverSigned = true;
    state.recentBookings = state.recentBookings.map(b =>
      b.bookingId === state.createdBooking.bookingId ? Object.assign({}, b, { waiverSigned: true }) : b
    );
    saveRecentBookings(state.recentBookings);
    state.step = 5;
    render();
  }

  async function submitCancellation() {
    if (state.cancelSubmitting) return;
    const bookingId = state.cancelBookingId.trim();
    const cancelToken = state.cancelToken.trim();
    const clientEmail = state.cancelEmail.trim();
    if (!bookingId) {
      state.cancelError = 'Please enter your booking confirmation ID.';
      state.cancelConfirmOpen = false;
      render();
      return;
    }
    if (!cancelToken && !clientEmail) {
      state.cancelError = 'Please enter either your cancellation token or the email address used to book.';
      state.cancelConfirmOpen = false;
      render();
      return;
    }

    state.cancelSubmitting = true;
    state.cancelError = '';
    state.cancelSuccess = '';
    render();

    const res = await gasRequest(
      'cancel',
      {
        bookingId,
        cancelToken,
        token: cancelToken,
        clientEmail,
        email: clientEmail,
        reason: state.cancelReason.trim(),
      },
      'POST'
    );

    state.cancelSubmitting = false;
    state.cancelConfirmOpen = false;
    if (!res.ok) {
      state.cancelError =
        res.error || 'We could not cancel that booking. Double-check your booking ID and email, or call (260) 357-5544.';
      render();
      return;
    }

    state.cancelSuccess = 'Appointment ' + bookingId + ' has been cancelled.';
    state.recentBookings = state.recentBookings.map(b =>
      b.bookingId.toLowerCase() === bookingId.toLowerCase()
        ? Object.assign({}, b, { status: 'CANCELLED' })
        : b
    );
    saveRecentBookings(state.recentBookings);
    render();
  }

  function resetBookingFlow() {
    state.step = 1;
    state.selectedSlot = null;
    state.createdBooking = null;
    state.clientErrors = {};
    state.bookingError = '';
    state.waiverAnswers = {};
    state.waiverErrors = {};
    state.waiverError = '';
    state.hasSignatureStroke = false;
    state.signatureDataUrl = '';
    state.waiverCompleted = false;
    state.copiedCode = false;
    render();
  }

  function downloadIcs(booking) {
    const biz = (state.config && state.config.businessName) || 'Wild Honey Spa';
    const content = Logic.buildIcsFile(booking, biz, '616 S Randolph St, Garrett, IN 46738');
    const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = (booking.bookingId || 'appointment') + '.ics';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function submitNewClientIntake() {
    if (state.intakeSubmitting) return;
    const validation = Logic.validateNewClientIntake(state.intake);
    state.intakeErrors = validation.errors;
    if (!validation.valid) {
      render();
      const firstErr = root.querySelector('.bk-err');
      if (firstErr) firstErr.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    state.intakeSubmitting = true;
    state.intakeError = '';
    render();

    const d = state.intake;
    const res = await gasRequest(
      'submitIntake',
      {
        bookingId: d.bookingId.trim(),
        clientName: d.clientName.trim(),
        clientEmail: d.clientEmail.trim(),
        clientPhone: d.clientPhone.trim(),
        dateOfBirth: d.dateOfBirth,
        emergencyContactName: d.emergencyContactName.trim(),
        emergencyContactPhone: d.emergencyContactPhone.trim(),
        skinType: d.skinType,
        skinConcerns: d.skinConcerns.slice(),
        currentRoutine: d.currentRoutine.trim(),
        allergies: d.allergies.trim(),
        medications: d.medications.trim(),
        recentActives: d.recentActives,
        pregnantOrNursing: d.pregnantOrNursing,
        recentProcedures: d.recentProcedures,
        medicalContraindications: d.medicalContraindications,
        clinicalNotes: d.clinicalNotes.trim(),
        consentConfirmed: d.consentConfirmed,
        policyConfirmed: d.policyConfirmed,
        signerName: d.signerName.trim(),
        signatureDataUrl: d.signatureDataUrl,
      },
      'POST'
    );

    state.intakeSubmitting = false;
    if (!res.ok) {
      state.intakeError =
        res.error ||
        'Could not save your intake form right now. Please try again or call (260) 357-5544.';
      render();
      return;
    }

    const data = res.data || {};
    state.intakeSubmitted = {
      intakeId: data.intakeId || 'IN-' + Date.now().toString(36).toUpperCase().slice(-6),
      submittedAtIso: data.submittedAtIso || new Date().toISOString(),
      clientName: d.clientName.trim(),
      clientEmail: d.clientEmail.trim(),
      clientPhone: d.clientPhone.trim(),
      skinType: d.skinType,
      skinConcerns: d.skinConcerns.slice(),
      bookingId: d.bookingId.trim(),
    };
    render();
  }

  function downloadIntakeCopy(submitted, intakeData) {
    const biz = (state.config && state.config.businessName) || 'Wild Honey Spa';
    const lines = [
      biz + ' — New Client Intake Confirmation',
      'Intake Reference: ' + submitted.intakeId,
      'Submitted: ' + new Date(submitted.submittedAtIso).toLocaleString(),
      submitted.bookingId ? 'Appointment Ref: ' + submitted.bookingId : null,
      '',
      'Client: ' + intakeData.clientName,
      'Email: ' + intakeData.clientEmail,
      'Phone: ' + intakeData.clientPhone,
      'Date of Birth: ' + intakeData.dateOfBirth,
      'Emergency Contact: ' + intakeData.emergencyContactName + ' (' + intakeData.emergencyContactPhone + ')',
      '',
      'Skin Type: ' + intakeData.skinType,
      'Skin Goals: ' + intakeData.skinConcerns.join(', '),
      'Current Home Routine: ' + (intakeData.currentRoutine || 'Not provided'),
      '',
      'Allergies: ' + intakeData.allergies,
      'Medications: ' + intakeData.medications,
      'Retinoids / Actives (14 days): ' + intakeData.recentActives,
      'Pregnant / Nursing: ' + intakeData.pregnantOrNursing,
      'Botox / Filler / Laser / Peel / Wax (14 days): ' + intakeData.recentProcedures,
      'Cold Sores / Keloids / Blood Thinners / Autoimmune: ' + intakeData.medicalContraindications,
      intakeData.clinicalNotes ? 'Additional Health Notes: ' + intakeData.clinicalNotes : null,
      '',
      'Signed By: ' + intakeData.signerName,
    ].filter(Boolean);
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = submitted.intakeId + '-intake.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function mountSignaturePad(canvas, placeholderEl, padTarget) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const target = padTarget || {
      getHasStroke: () => state.hasSignatureStroke,
      setHasStroke: v => { state.hasSignatureStroke = v; },
      getDataUrl: () => state.signatureDataUrl,
      setDataUrl: v => { state.signatureDataUrl = v; },
      clearError: () => { if (state.waiverErrors.signature) delete state.waiverErrors.signature; },
    };

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(280, Math.round(rect.width || 480));
    const height = 164;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = '#2d1e15';

    if (target.getHasStroke() && target.getDataUrl()) {
      const img = new Image();
      img.onload = () => ctx.drawImage(img, 0, 0, width, height);
      img.src = target.getDataUrl();
      if (placeholderEl) placeholderEl.hidden = true;
    }

    let drawing = false;
    let lastPt = null;

    function pointFromEvent(ev) {
      const box = canvas.getBoundingClientRect();
      return {
        x: ev.clientX - box.left,
        y: ev.clientY - box.top,
      };
    }

    canvas.addEventListener('pointerdown', ev => {
      ev.preventDefault();
      canvas.setPointerCapture(ev.pointerId);
      drawing = true;
      lastPt = pointFromEvent(ev);
      ctx.beginPath();
      ctx.arc(lastPt.x, lastPt.y, 1.1, 0, Math.PI * 2);
      ctx.fillStyle = '#2d1e15';
      ctx.fill();
      target.setHasStroke(true);
      if (placeholderEl) placeholderEl.hidden = true;
    });

    canvas.addEventListener('pointermove', ev => {
      if (!drawing) return;
      ev.preventDefault();
      const pt = pointFromEvent(ev);
      ctx.beginPath();
      ctx.moveTo(lastPt.x, lastPt.y);
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
      lastPt = pt;
    });

    function endStroke() {
      if (!drawing) return;
      drawing = false;
      lastPt = null;
      target.setDataUrl(canvas.toDataURL('image/png'));
      target.clearError();
      if (target.onStrokeEnd) target.onStrokeEnd();
    }

    canvas.addEventListener('pointerup', endStroke);
    canvas.addEventListener('pointercancel', endStroke);
  }

  // Rendering helpers (strictly safe DOM creation — zero innerHTML!)
  // The header is rebuilt on each step. Observe its stable container once.
  let logoInRange = !('IntersectionObserver' in window);
  if (!logoInRange) {
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      logoInRange = true;
      const logo = root.querySelector('.booking-logo');
      if (logo) logo.src = logo.dataset.src;
    }, { rootMargin: '240px' });
    observer.observe(root);
  }

  function renderHeader() {
    const bizName = (state.config && state.config.businessName) || 'Wild Honey Spa';
    const safeLogo = Logic.validateSafeUrl(state.config && state.config.logoUrl, { allowRelative: true });

    const brandTitle = el(
      'div',
      null,
      el('div', { className: 'label', text: 'Online booking & client portal' }),
      el(
        'div',
        { className: 'booking-brand-row' },
        safeLogo ? el('img', {
          className: 'booking-logo', alt: bizName, referrerPolicy: 'no-referrer',
          [logoInRange ? 'src' : 'data-src']: safeLogo,
        }) : null,
        el('h2', null, 'Reserve ', el('em', { text: 'your visit.' }))
      ),
      el('p', {
        className: 'booking-sub',
        text:
          bizName +
          ' live availability, digital intake waivers, self-cancellation, and team schedule.',
      })
    );

    const tabs = el(
      'div',
      { className: 'booking-tabs', role: 'tablist', 'aria-label': 'Booking workspace' },
      ...[
        { id: 'book', label: 'Book a visit' },
        { id: 'intake', label: 'New client intake' },
        { id: 'cancel', label: 'Manage / Cancel' },
        { id: 'schedule', label: 'Staff schedule' },
      ].map(t =>
        el('button', {
          type: 'button',
          className: 'booking-tab',
          role: 'tab',
          id: 'bk-tab-' + t.id,
          'aria-selected': String(state.tab === t.id),
          text: t.label,
          onClick: () => {
            state.tab = t.id;
            render();
            if (t.id === 'schedule') loadScheduleSlots();
          },
        })
      )
    );

    return el('div', { className: 'booking-head' }, brandTitle, tabs);
  }

  function renderStepper() {
    const service = getSelectedService();
    const showWaiver = !service || service.requiresWaiver;
    const steps = [
      { n: 1, label: 'Treatment' },
      { n: 2, label: 'Date & time' },
      { n: 3, label: 'Your details' },
    ];
    if (showWaiver) steps.push({ n: 4, label: 'Digital waiver' });

    return el(
      'ol',
      { className: 'booking-stepper', 'aria-label': 'Booking steps' },
      ...steps.map(s => {
        const isCurrent = state.step === s.n;
        const isDone = state.step > s.n;
        // Never navigate back past booking creation once bookingId is held (step 4 or 5)
        const canClick = isDone && state.step < 4;
        return el(
          'li',
          null,
          el(
            'button',
            {
              type: 'button',
              className: 'booking-step-btn' + (isDone ? ' is-done' : ''),
              'aria-current': isCurrent ? 'step' : undefined,
              disabled: !canClick && !isCurrent,
              onClick: () => {
                if (!canClick) return;
                state.step = s.n;
                render();
              },
            },
            el('span', { className: 'step-num', text: '0' + s.n }),
            el('span', { text: s.label })
          )
        );
      })
    );
  }

  function renderSummaryRail() {
    const service = getSelectedService();
    const staff = getSelectedStaff();
    const tz = (state.config && state.config.timezone) || 'America/Indiana/Indianapolis';
    const b = state.createdBooking;

    const rows = [
      {
        label: 'Treatment',
        val: (b && b.serviceName) || (service && service.name) || 'Choose a service',
      },
      {
        label: 'Duration',
        val: service ? Logic.formatDuration(service.durationMins) : '—',
      },
      {
        label: 'Esthetician',
        val: (b && b.staffName) || (staff && staff.name) || '—',
      },
      {
        label: 'Date',
        val: state.selectedDate && state.step >= 2 ? formatFriendlyDate(state.selectedDate) : '—',
      },
      {
        label: 'Time',
        val: (b && b.slotLabel) || (state.selectedSlot && state.selectedSlot.label) || '—',
      },
      {
        label: 'Waiver',
        val: service
          ? service.requiresWaiver
            ? state.waiverCompleted
              ? 'Signed & filed'
              : 'Required online'
            : 'Not required'
          : '—',
      },
    ];

    const dl = el(
      'dl',
      { className: 'receipt-rows' },
      ...rows.map(r =>
        el(
          'div',
          { className: 'receipt-row' },
          el('dt', { text: r.label }),
          el('dd', { text: r.val })
        )
      ),
      el(
        'div',
        { className: 'receipt-row receipt-total' },
        el('dt', { text: 'Total' }),
        el('dd', {
          text: service
            ? Number(service.price) === 0
              ? 'Complimentary'
              : Logic.formatCurrency(service.price)
            : '—',
        })
      )
    );

    return el(
      'aside',
      { className: 'booking-summary', 'aria-label': 'Appointment summary' },
      el('h3', { className: 'booking-summary-title', text: 'Appointment summary' }),
      dl,
      el('p', {
        className: 'receipt-note',
        text:
          'Times shown in ' +
          tz.replace(/_/g, ' ') +
          '. Free cancellation up to 24 hours before your visit.',
      })
    );
  }

  function renderStep1Service() {
    const q = state.serviceQuery.trim().toLowerCase();
    const filtered = state.services.filter(
      s => !q || String(s.name || '').toLowerCase().includes(q)
    );

    const searchWrap =
      state.services.length > 5
        ? el(
            'div',
            { className: 'bk-search' },
            el('input', {
              type: 'search',
              value: state.serviceQuery,
              placeholder: 'Filter treatments',
              'aria-label': 'Filter treatments',
              onInput: e => {
                state.serviceQuery = e.target.value;
                render();
                const input = root.querySelector('.bk-search input');
                if (input) {
                  input.focus();
                  input.setSelectionRange(input.value.length, input.value.length);
                }
              },
            })
          )
        : null;

    const listEl =
      filtered.length > 0
        ? el(
            'div',
            { className: 'service-list', role: 'group', 'aria-label': 'Available services' },
            ...filtered.map(s => {
              const metaParts = [Logic.formatDuration(s.durationMins)];
              if (s.requiresWaiver) metaParts.push('Digital waiver required');
              else metaParts.push('No waiver needed');
              const staffCount = Logic.getEligibleStaffForService(s, state.staff).length;
              if (staffCount === 1) {
                const only = Logic.getEligibleStaffForService(s, state.staff)[0];
                metaParts.push('With ' + only.name);
              }
              return el(
                'button',
                {
                  type: 'button',
                  className: 'service-row',
                  'aria-pressed': String(state.selectedServiceId === s.serviceId),
                  onClick: () => selectService(s.serviceId, true),
                },
                el(
                  'span',
                  null,
                  el('span', { className: 'service-name', text: s.name }),
                  el('span', { className: 'service-meta', text: metaParts.join(' · ') })
                ),
                el('span', {
                  className: 'service-price',
                  text: Number(s.price) === 0 ? 'Complimentary' : Logic.formatCurrency(s.price),
                })
              );
            })
          )
        : el(
            'div',
            { className: 'bk-empty' },
            el('p', { text: 'No treatments match “' + state.serviceQuery + '”.' }),
            el('button', {
              type: 'button',
              className: 'bk-btn-secondary',
              text: 'Show all treatments',
              onClick: () => {
                state.serviceQuery = '';
                render();
              },
            })
          );

    return el(
      'div',
      null,
      el('h3', { className: 'step-heading', text: 'Select a treatment' }),
      el('p', {
        className: 'step-lead',
        text: 'Choose a service to see real-time openings with an available esthetician.',
      }),
      searchWrap,
      listEl
    );
  }

  function renderStep2DateTime() {
    const service = getSelectedService();
    const eligibleStaff = Logic.getEligibleStaffForService(service, state.staff);

    // Build 14-day quick scroller bounded by maxDaysAhead
    const maxDays = Math.min(14, Number(state.config && state.config.maxDaysAhead) || 14);
    const today = new Date();
    const dateChips = [];
    for (let i = 0; i < maxDays; i++) {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
      const key = Logic.formatDateKey(d);
      dateChips.push(
        el(
          'button',
          {
            type: 'button',
            className: 'date-chip',
            'aria-pressed': String(state.selectedDate === key),
            onClick: () => {
              state.selectedDate = key;
              loadSlots();
            },
          },
          el('span', { className: 'd-dow', text: d.toLocaleDateString('en-US', { weekday: 'short' }) }),
          el('span', { className: 'd-num', text: String(d.getDate()) }),
          el('span', { className: 'd-mon', text: d.toLocaleDateString('en-US', { month: 'short' }) })
        )
      );
    }

    let slotContent;
    if (state.slotsLoading) {
      slotContent = el(
        'div',
        { className: 'skeleton-grid', 'aria-busy': 'true', 'aria-label': 'Loading open times' },
        ...Array.from({ length: 8 }, () => el('div', { className: 'skeleton-bar' }))
      );
    } else if (state.slotsError) {
      slotContent = el(
        'div',
        { className: 'booking-banner is-error' },
        el('span', { text: state.slotsError }),
        el('button', {
          type: 'button',
          className: 'bk-btn-secondary',
          text: 'Retry',
          onClick: () => loadSlots(),
        })
      );
    } else if (state.slots.length === 0) {
      slotContent = el(
        'div',
        { className: 'bk-empty' },
        el('p', {
          text: 'No open times available on ' + formatFriendlyDate(state.selectedDate) + '.',
        }),
        el('button', {
          type: 'button',
          className: 'bk-btn-secondary',
          text: 'Check next day',
          onClick: () => {
            const cur = Logic.parseDateKey(state.selectedDate) || new Date();
            cur.setDate(cur.getDate() + 1);
            const nextKey = Logic.formatDateKey(cur);
            if (nextKey <= getMaxDateStr()) {
              state.selectedDate = nextKey;
              loadSlots();
            }
          },
        })
      );
    } else {
      slotContent = el(
        'div',
        { className: 'slot-grid', role: 'group', 'aria-label': 'Available time slots' },
        ...state.slots.map(slot =>
          el('button', {
            type: 'button',
            className: 'slot-btn',
            'aria-pressed': String(Boolean(state.selectedSlot && state.selectedSlot.startIso === slot.startIso)),
            text: slot.label,
            onClick: () => {
              state.selectedSlot = slot;
              render();
            },
          })
        )
      );
    }

    return el(
      'div',
      null,
      el('h3', { className: 'step-heading', text: 'Choose esthetician & time' }),
      el('p', {
        className: 'step-lead',
        text: service
          ? service.name + ' · ' + Logic.formatDuration(service.durationMins)
          : 'Select a date to view open appointment times.',
      }),
      el(
        'div',
        { className: 'field-group' },
        el('span', { className: 'field-label', text: 'Provider' }),
        el(
          'div',
          { className: 'staff-picker', role: 'group', 'aria-label': 'Select provider' },
          ...eligibleStaff.map(member =>
            el(
              'button',
              {
                type: 'button',
                className: 'staff-option',
                'aria-pressed': String(state.selectedStaffId === member.staffId),
                onClick: () => {
                  state.selectedStaffId = member.staffId;
                  loadSlots();
                },
              },
              el('strong', { text: member.name }),
              el('small', {
                text: member.scheduleMode === 'OPEN_EVENT' ? 'Open calendar blocks' : 'Standard studio hours',
              })
            )
          )
        )
      ),
      el(
        'div',
        { className: 'field-group' },
        el(
          'div',
          { className: 'date-bar' },
          el('span', { className: 'field-label', text: 'Date' }),
          el(
            'label',
            { className: 'date-input-wrap' },
            'Jump to date',
            el('input', {
              type: 'date',
              className: 'date-input',
              value: state.selectedDate,
              min: getTodayDateStr(),
              max: getMaxDateStr(),
              'aria-label': 'Choose appointment date',
              onChange: e => {
                if (e.target.value) {
                  state.selectedDate = e.target.value;
                  loadSlots();
                }
              },
            })
          )
        ),
        el('div', { className: 'date-strip', role: 'group', 'aria-label': 'Upcoming dates' }, ...dateChips)
      ),
      el(
        'div',
        { className: 'field-group' },
        el('span', {
          className: 'field-label',
          text: 'Available times · ' + formatFriendlyDate(state.selectedDate),
        }),
        slotContent
      ),
      el(
        'div',
        { className: 'bk-actions' },
        el('button', {
          type: 'button',
          className: 'bk-btn-secondary',
          text: '← Change treatment',
          onClick: () => {
            state.step = 1;
            render();
          },
        }),
        el('button', {
          type: 'button',
          className: 'bk-btn-primary',
          disabled: !state.selectedSlot,
          text: state.selectedSlot
            ? 'Continue with ' + state.selectedSlot.label + ' →'
            : 'Select a time to continue',
          onClick: () => {
            if (!state.selectedSlot) return;
            state.step = 3;
            render();
          },
        })
      )
    );
  }

  function renderStep3Details() {
    const service = getSelectedService();
    const needsWaiver = Boolean(service && service.requiresWaiver && state.waiverFields.length > 0);

    const form = el(
      'form',
      {
        className: 'bk-form',
        novalidate: true,
        onSubmit: e => {
          e.preventDefault();
          submitBooking();
        },
      },
      state.bookingError
        ? el('div', { className: 'booking-banner is-error', role: 'alert', text: state.bookingError })
        : null,
      el(
        'div',
        { className: 'bk-field' },
        el('label', { for: 'bk-name' }, 'Full name', el('span', { className: 'bk-req', text: '*' })),
        el('input', {
          id: 'bk-name',
          type: 'text',
          className: 'bk-input',
          autocomplete: 'name',
          placeholder: 'Jane Doe',
          value: state.clientName,
          'aria-invalid': state.clientErrors.clientName ? 'true' : undefined,
          'aria-describedby': state.clientErrors.clientName ? 'bk-name-err' : undefined,
          onInput: e => {
            state.clientName = e.target.value;
            if (state.clientErrors.clientName) delete state.clientErrors.clientName;
          },
        }),
        state.clientErrors.clientName
          ? el('span', { id: 'bk-name-err', className: 'bk-err', text: state.clientErrors.clientName })
          : null
      ),
      el(
        'div',
        { className: 'bk-form-row' },
        el(
          'div',
          { className: 'bk-field' },
          el('label', { for: 'bk-email' }, 'Email address', el('span', { className: 'bk-req', text: '*' })),
          el('input', {
            id: 'bk-email',
            type: 'email',
            className: 'bk-input',
            autocomplete: 'email',
            inputmode: 'email',
            placeholder: 'jane@example.com',
            value: state.clientEmail,
            'aria-invalid': state.clientErrors.clientEmail ? 'true' : undefined,
            'aria-describedby': state.clientErrors.clientEmail ? 'bk-email-err' : undefined,
            onInput: e => {
              state.clientEmail = e.target.value;
              if (state.clientErrors.clientEmail) delete state.clientErrors.clientEmail;
            },
          }),
          state.clientErrors.clientEmail
            ? el('span', { id: 'bk-email-err', className: 'bk-err', text: state.clientErrors.clientEmail })
            : null
        ),
        el(
          'div',
          { className: 'bk-field' },
          el('label', { for: 'bk-phone' }, 'Mobile phone', el('span', { className: 'bk-req', text: '*' })),
          el('input', {
            id: 'bk-phone',
            type: 'tel',
            className: 'bk-input',
            autocomplete: 'tel',
            inputmode: 'tel',
            placeholder: '(260) 555-0199',
            value: state.clientPhone,
            'aria-invalid': state.clientErrors.clientPhone ? 'true' : undefined,
            'aria-describedby': state.clientErrors.clientPhone ? 'bk-phone-err' : undefined,
            onInput: e => {
              state.clientPhone = e.target.value;
              if (state.clientErrors.clientPhone) delete state.clientErrors.clientPhone;
            },
          }),
          state.clientErrors.clientPhone
            ? el('span', { id: 'bk-phone-err', className: 'bk-err', text: state.clientErrors.clientPhone })
            : null
        )
      ),
      el('p', {
        className: 'bk-hint',
        text: needsWaiver
          ? 'Your appointment slot will be reserved immediately, followed by your digital intake waiver.'
          : 'We’ll email your confirmation details and self-cancellation reference.',
      }),
      el(
        'div',
        { className: 'bk-actions' },
        el('button', {
          type: 'button',
          className: 'bk-btn-secondary',
          disabled: state.bookingSubmitting,
          text: '← Change time',
          onClick: () => {
            state.step = 2;
            render();
          },
        }),
        el('button', {
          type: 'submit',
          className: 'bk-btn-primary',
          disabled: state.bookingSubmitting,
          text: state.bookingSubmitting
            ? 'Reserving slot…'
            : needsWaiver
            ? 'Reserve & continue to waiver →'
            : 'Confirm reservation',
        })
      )
    );

    return el(
      'div',
      null,
      el('h3', { className: 'step-heading', text: 'Guest details' }),
      el('p', {
        className: 'step-lead',
        text: 'Enter your contact information to reserve this time.',
      }),
      form
    );
  }

  function renderStep4Waiver() {
    const b = state.createdBooking;
    const fieldsDom = state.waiverFields.map((field, idx) => {
      const key = String(field.title || 'Section ' + (idx + 1));
      const errMsg = state.waiverErrors[key];
      const fieldId = 'waiver-f-' + idx;

      let control;
      if (field.type === 'CHECKBOX') {
        control = el(
          'label',
          { className: 'waiver-check-label', for: fieldId },
          el('input', {
            id: fieldId,
            type: 'checkbox',
            checked: state.waiverAnswers[key] === true,
            onChange: e => {
              state.waiverAnswers[key] = e.target.checked;
              if (state.waiverErrors[key]) {
                delete state.waiverErrors[key];
                render();
              }
            },
          }),
          el('span', { text: field.body || 'I acknowledge and agree.' })
        );
      } else if (field.type === 'YES_NO') {
        control = el(
          'div',
          null,
          field.body ? el('p', { className: 'waiver-body', text: field.body }) : null,
          el(
            'div',
            { className: 'waiver-yesno', role: 'radiogroup', 'aria-label': key },
            ...['YES', 'NO'].map(choice =>
              el('button', {
                type: 'button',
                className: 'waiver-choice',
                'aria-pressed': String(state.waiverAnswers[key] === choice),
                text: choice === 'YES' ? 'Yes' : 'No',
                onClick: () => {
                  state.waiverAnswers[key] = choice;
                  if (state.waiverErrors[key]) delete state.waiverErrors[key];
                  render();
                },
              })
            )
          )
        );
      } else {
        control = el(
          'div',
          null,
          field.body ? el('p', { className: 'waiver-body', text: field.body }) : null,
          el('textarea', {
            id: fieldId,
            className: 'bk-textarea',
            placeholder: 'Enter details or type “None”',
            value: typeof state.waiverAnswers[key] === 'string' ? state.waiverAnswers[key] : '',
            'aria-label': key,
            'aria-invalid': errMsg ? 'true' : undefined,
            onInput: e => {
              state.waiverAnswers[key] = e.target.value;
              if (state.waiverErrors[key]) delete state.waiverErrors[key];
            },
          })
        );
      }

      return el(
        'div',
        { className: 'waiver-item' },
        el(
          'div',
          { className: 'waiver-title' },
          key,
          field.required ? el('span', { className: 'bk-req', text: '*' }) : el('span', { className: 'bk-hint', text: ' (Optional)' })
        ),
        control,
        errMsg ? el('div', { className: 'bk-err', text: errMsg }) : null
      );
    });

    const sigPlaceholder = el('span', { className: 'sig-placeholder', text: 'Sign here with finger or mouse' });
    const sigCanvas = el('canvas', {
      className: 'sig-canvas',
      'aria-label': 'Digital signature pad',
      role: 'img',
    });

    const clearSigBtn = el('button', {
      type: 'button',
      className: 'bk-link-btn',
      text: 'Clear signature',
      onClick: () => {
        const ctx = sigCanvas.getContext('2d');
        if (ctx) ctx.clearRect(0, 0, sigCanvas.width, sigCanvas.height);
        state.hasSignatureStroke = false;
        state.signatureDataUrl = '';
        sigPlaceholder.hidden = false;
      },
    });

    const form = el(
      'form',
      {
        className: 'bk-form',
        novalidate: true,
        onSubmit: e => {
          e.preventDefault();
          submitWaiver();
        },
      },
      el(
        'div',
        { className: 'booking-banner is-success' },
        el('span', {
          text:
            'Time slot reserved · Ref ' +
            (b ? b.bookingId : '') +
            '. Complete and sign your digital waiver below to finalize.',
        })
      ),
      state.waiverError
        ? el('div', { className: 'booking-banner is-error', role: 'alert', text: state.waiverError })
        : null,
      el('div', { className: 'waiver-list' }, ...fieldsDom),
      el(
        'div',
        { className: 'bk-field' },
        el('label', { for: 'bk-signer' }, 'Typed full legal name', el('span', { className: 'bk-req', text: '*' })),
        el('input', {
          id: 'bk-signer',
          type: 'text',
          className: 'bk-input',
          value: state.signerName,
          placeholder: 'Type your full name',
          'aria-invalid': state.waiverErrors.signerName ? 'true' : undefined,
          onInput: e => {
            state.signerName = e.target.value;
            if (state.waiverErrors.signerName) delete state.waiverErrors.signerName;
          },
        }),
        state.waiverErrors.signerName
          ? el('span', { className: 'bk-err', text: state.waiverErrors.signerName })
          : null
      ),
      el(
        'div',
        { className: 'sig-wrap' },
        el(
          'div',
          { className: 'sig-head' },
          el('span', { className: 'field-label', text: 'Draw signature *' }),
          clearSigBtn
        ),
        el(
          'div',
          { className: 'sig-canvas-box' + (state.waiverErrors.signature ? ' has-error' : '') },
          sigCanvas,
          el('div', { className: 'sig-baseline', 'aria-hidden': 'true' }),
          sigPlaceholder
        ),
        state.waiverErrors.signature
          ? el('span', { className: 'bk-err', text: state.waiverErrors.signature })
          : null
      ),
      el(
        'div',
        { className: 'bk-actions' },
        el('span', { className: 'bk-hint', text: 'Encrypted submission · Saved with your appointment record' }),
        el('button', {
          type: 'submit',
          className: 'bk-btn-primary',
          disabled: state.waiverSubmitting,
          text: state.waiverSubmitting ? 'Saving signed waiver…' : 'Sign waiver & finish booking',
        })
      )
    );

    // Mount canvas after insertion into DOM
    requestAnimationFrame(() => {
      if (document.body.contains(sigCanvas)) {
        mountSignaturePad(sigCanvas, sigPlaceholder);
      }
    });

    return el(
      'div',
      null,
      el('h3', { className: 'step-heading', text: 'Digital intake & waiver' }),
      el('p', {
        className: 'step-lead',
        text: 'Please review each section and sign below before your visit.',
      }),
      form
    );
  }

  function renderStep5Confirmed() {
    const b = state.createdBooking;
    if (!b) return null;

    const svgNS = 'http://www.w3.org/2000/svg';
    const checkSvg = document.createElementNS(svgNS, 'svg');
    checkSvg.setAttribute('viewBox', '0 0 24 24');
    checkSvg.setAttribute('width', '24');
    checkSvg.setAttribute('height', '24');
    checkSvg.setAttribute('fill', 'none');
    checkSvg.setAttribute('stroke', 'currentColor');
    checkSvg.setAttribute('stroke-width', '2.2');
    checkSvg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('d', 'M5 13l4 4L19 7');
    checkSvg.appendChild(path);

    const policy = Logic.computeCancellationPolicy(b.startIso, new Date());

    return el(
      'div',
      { 'aria-live': 'polite' },
      el(
        'div',
        { className: 'bk-confirm-head' },
        el('span', { className: 'bk-check-icon' }, checkSvg),
        el(
          'div',
          null,
          el('h3', { className: 'step-heading', text: 'You’re booked.' }),
          el('p', {
            className: 'bk-hint',
            text:
              b.serviceName +
              ' with ' +
              b.staffName +
              ' on ' +
              formatFriendlyDate(b.date) +
              ' at ' +
              b.slotLabel +
              '.',
          })
        )
      ),
      el(
        'div',
        { className: 'bk-code-bar' },
        el(
          'div',
          null,
          el('span', { className: 'field-label', text: 'Confirmation code' }),
          el('div', { className: 'bk-code-val', text: b.bookingId || 'CONFIRMED' })
        ),
        el('button', {
          type: 'button',
          className: 'bk-btn-secondary',
          text: state.copiedCode ? 'Copied' : 'Copy code',
          onClick: async () => {
            try {
              await navigator.clipboard.writeText(b.bookingId || '');
              state.copiedCode = true;
              render();
            } catch {
              // Ignore clipboard permission denial
            }
          },
        })
      ),
      el('p', {
        className: 'bk-hint',
        text:
          (b.waiverSigned ? 'Digital waiver signed and attached to your reservation. ' : '') +
          policy.summary,
      }),
      el(
        'div',
        { className: 'bk-actions' },
        el('button', {
          type: 'button',
          className: 'bk-btn-secondary',
          text: 'Add to calendar (.ics)',
          onClick: () => downloadIcs(b),
        }),
        el('button', {
          type: 'button',
          className: 'bk-link-btn',
          text: 'First visit? Complete client intake',
          onClick: () => {
            state.tab = 'intake';
            state.intakeSubmitted = null;
            state.intake.bookingId = b.bookingId || '';
            state.intake.clientName = b.clientName || '';
            state.intake.clientEmail = b.clientEmail || '';
            state.intake.clientPhone = b.clientPhone || '';
            if (!state.intake.signerEdited) state.intake.signerName = b.clientName || '';
            render();
          },
        }),
        el('button', {
          type: 'button',
          className: 'bk-link-btn',
          text: 'Need to cancel this visit?',
          onClick: () => {
            state.tab = 'cancel';
            state.cancelBookingId = b.bookingId || '';
            state.cancelToken = b.cancelToken || '';
            state.cancelEmail = b.clientEmail || '';
            state.cancelError = '';
            state.cancelSuccess = '';
            state.cancelConfirmOpen = false;
            render();
          },
        }),
        el('button', {
          type: 'button',
          className: 'bk-btn-primary',
          text: 'Book another visit',
          onClick: () => resetBookingFlow(),
        })
      )
    );
  }

  function renderIntakeTab() {
    const d = state.intake;
    const errs = state.intakeErrors;
    const progress = Logic.computeIntakeProgress(d);

    const sidebar = el(
      'aside',
      { className: 'booking-summary', 'aria-label': 'Intake checklist' },
      el('h3', { className: 'booking-summary-title', text: 'Intake checklist' }),
      el(
        'dl',
        { className: 'receipt-rows' },
        ...[
          { label: '1. Contact & emergency', done: progress.contactDone },
          { label: '2. Skin profile & goals', done: progress.skinDone },
          { label: '3. Health & safety', done: progress.healthDone },
          { label: '4. Consent & signature', done: progress.consentDone },
        ].map(row =>
          el(
            'div',
            { className: 'receipt-row' },
            el('dt', { text: row.label }),
            el('dd', {
              className: 'intake-checklist-status' + (row.done ? ' is-done' : ''),
              text: row.done ? 'Complete' : 'Required',
            })
          )
        ),
        el(
          'div',
          { className: 'receipt-row receipt-total' },
          el('dt', { text: 'Progress' }),
          el('dd', { text: progress.completedCount + ' of ' + progress.totalCount })
        )
      ),
      el('p', {
        className: 'receipt-note',
        text: 'Your health and skincare history is kept private for your esthetician so we can tailor every product and treatment safely to your skin.',
      })
    );

    if (state.intakeSubmitted) {
      const sub = state.intakeSubmitted;
      const svgNS = 'http://www.w3.org/2000/svg';
      const checkSvg = document.createElementNS(svgNS, 'svg');
      checkSvg.setAttribute('viewBox', '0 0 24 24');
      checkSvg.setAttribute('width', '24');
      checkSvg.setAttribute('height', '24');
      checkSvg.setAttribute('fill', 'none');
      checkSvg.setAttribute('stroke', 'currentColor');
      checkSvg.setAttribute('stroke-width', '2.2');
      checkSvg.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS(svgNS, 'path');
      path.setAttribute('d', 'M5 13l4 4L19 7');
      checkSvg.appendChild(path);

      return el(
        'div',
        { className: 'booking-grid', role: 'tabpanel', 'aria-labelledby': 'bk-tab-intake' },
        el(
          'div',
          { className: 'booking-stage', 'aria-live': 'polite' },
          el(
            'div',
            { className: 'bk-confirm-head' },
            el('span', { className: 'bk-check-icon' }, checkSvg),
            el(
              'div',
              null,
              el('h3', { className: 'step-heading', text: 'New client intake received.' }),
              el('p', {
                className: 'bk-hint',
                text: 'Thank you, ' + sub.clientName + '. Your esthetician has your skincare profile and signed consent on file.',
              })
            )
          ),
          el(
            'div',
            { className: 'bk-code-bar' },
            el(
              'div',
              null,
              el('span', { className: 'field-label', text: 'Intake reference' }),
              el('div', { className: 'bk-code-val', text: sub.intakeId })
            ),
            el('button', {
              type: 'button',
              className: 'bk-btn-secondary',
              text: 'Download copy (.txt)',
              onClick: () => downloadIntakeCopy(sub, d),
            })
          ),
          el('p', {
            className: 'bk-hint',
            text:
              'Skin type: ' +
              sub.skinType +
              ' · Goals: ' +
              sub.skinConcerns.join(', ') +
              (sub.bookingId ? ' · Linked to booking ' + sub.bookingId : ''),
          }),
          el(
            'div',
            { className: 'bk-actions' },
            el('button', {
              type: 'button',
              className: 'bk-btn-secondary',
              text: 'Submit another intake',
              onClick: () => {
                state.intake = createEmptyIntake();
                state.intakeErrors = {};
                state.intakeError = '';
                state.intakeSubmitted = null;
                render();
              },
            }),
            el('button', {
              type: 'button',
              className: 'bk-btn-primary',
              text: 'Book a visit now →',
              onClick: () => {
                state.clientName = sub.clientName;
                state.clientEmail = sub.clientEmail;
                state.clientPhone = sub.clientPhone;
                state.tab = 'book';
                state.step = 1;
                render();
              },
            })
          )
        ),
        sidebar
      );
    }

    const safetyQuestions = [
      {
        key: 'recentActives',
        label: 'Have you used prescription retinoids (Retin-A, tretinoin, Accutane) or strong exfoliants in the past 14 days?',
      },
      {
        key: 'pregnantOrNursing',
        label: 'Are you currently pregnant, nursing, or trying to conceive?',
      },
      {
        key: 'recentProcedures',
        label: 'Have you had Botox, dermal fillers, laser, a chemical peel, or facial waxing in the past 14 days?',
      },
      {
        key: 'medicalContraindications',
        label: 'Do you have a history of cold sores, keloid scarring, blood thinners, or autoimmune skin conditions?',
      },
    ];

    const anyYes = safetyQuestions.some(q => d[q.key] === 'YES');

    const sigPlaceholder = el('span', { className: 'sig-placeholder', text: 'Sign here with finger or mouse' });
    const sigCanvas = el('canvas', {
      className: 'sig-canvas',
      id: 'in-sig-canvas',
      'aria-label': 'New client intake digital signature pad',
      role: 'img',
    });

    const clearSigBtn = el('button', {
      type: 'button',
      className: 'bk-link-btn',
      text: 'Clear signature',
      onClick: () => {
        const ctx = sigCanvas.getContext('2d');
        if (ctx) ctx.clearRect(0, 0, sigCanvas.width, sigCanvas.height);
        d.hasSignatureStroke = false;
        d.signatureDataUrl = '';
        sigPlaceholder.hidden = false;
        render();
      },
    });

    const form = el(
      'form',
      {
        className: 'bk-form',
        novalidate: true,
        onSubmit: e => {
          e.preventDefault();
          submitNewClientIntake();
        },
      },
      state.intakeError
        ? el('div', { className: 'booking-banner is-error', role: 'alert', text: state.intakeError })
        : null,

      // Section 1: Contact & Emergency
      el(
        'div',
        { className: 'intake-section' },
        el(
          'div',
          { className: 'intake-section-head' },
          el('h4', { className: 'intake-section-title', text: 'Client & emergency contact' }),
          el('span', { className: 'intake-section-num', text: '01 / 04' })
        ),
        el(
          'div',
          { className: 'bk-form' },
          el(
            'div',
            { className: 'bk-form-row' },
            el(
              'div',
              { className: 'bk-field' },
              el('label', { for: 'in-name' }, 'Full legal name', el('span', { className: 'bk-req', text: '*' })),
              el('input', {
                id: 'in-name',
                type: 'text',
                className: 'bk-input',
                autocomplete: 'name',
                placeholder: 'Jane Doe',
                value: d.clientName,
                'aria-invalid': errs.clientName ? 'true' : undefined,
                onInput: e => {
                  d.clientName = e.target.value;
                  if (!d.signerEdited) {
                    d.signerName = e.target.value;
                    if (errs.signerName && e.target.value.trim().length >= 2) delete errs.signerName;
                  }
                  if (errs.clientName) delete errs.clientName;
                },
              }),
              errs.clientName ? el('span', { className: 'bk-err', text: errs.clientName }) : null
            ),
            el(
              'div',
              { className: 'bk-field' },
              el('label', { for: 'in-dob' }, 'Date of birth', el('span', { className: 'bk-req', text: '*' })),
              el('input', {
                id: 'in-dob',
                type: 'date',
                className: 'bk-input',
                value: d.dateOfBirth,
                max: getTodayDateStr(),
                'aria-invalid': errs.dateOfBirth ? 'true' : undefined,
                onChange: e => {
                  d.dateOfBirth = e.target.value;
                  if (errs.dateOfBirth) delete errs.dateOfBirth;
                  render();
                },
              }),
              errs.dateOfBirth ? el('span', { className: 'bk-err', text: errs.dateOfBirth }) : null
            )
          ),
          el(
            'div',
            { className: 'bk-form-row' },
            el(
              'div',
              { className: 'bk-field' },
              el('label', { for: 'in-email' }, 'Email address', el('span', { className: 'bk-req', text: '*' })),
              el('input', {
                id: 'in-email',
                type: 'email',
                className: 'bk-input',
                autocomplete: 'email',
                placeholder: 'jane@example.com',
                value: d.clientEmail,
                'aria-invalid': errs.clientEmail ? 'true' : undefined,
                onInput: e => {
                  d.clientEmail = e.target.value;
                  if (errs.clientEmail) delete errs.clientEmail;
                },
              }),
              errs.clientEmail ? el('span', { className: 'bk-err', text: errs.clientEmail }) : null
            ),
            el(
              'div',
              { className: 'bk-field' },
              el('label', { for: 'in-phone' }, 'Mobile phone', el('span', { className: 'bk-req', text: '*' })),
              el('input', {
                id: 'in-phone',
                type: 'tel',
                className: 'bk-input',
                autocomplete: 'tel',
                placeholder: '(260) 555-0199',
                value: d.clientPhone,
                'aria-invalid': errs.clientPhone ? 'true' : undefined,
                onInput: e => {
                  d.clientPhone = e.target.value;
                  if (errs.clientPhone) delete errs.clientPhone;
                },
              }),
              errs.clientPhone ? el('span', { className: 'bk-err', text: errs.clientPhone }) : null
            )
          ),
          el(
            'div',
            { className: 'bk-form-row' },
            el(
              'div',
              { className: 'bk-field' },
              el('label', { for: 'in-em-name' }, 'Emergency contact name', el('span', { className: 'bk-req', text: '*' })),
              el('input', {
                id: 'in-em-name',
                type: 'text',
                className: 'bk-input',
                placeholder: 'Full name',
                value: d.emergencyContactName,
                'aria-invalid': errs.emergencyContactName ? 'true' : undefined,
                onInput: e => {
                  d.emergencyContactName = e.target.value;
                  if (errs.emergencyContactName) delete errs.emergencyContactName;
                },
              }),
              errs.emergencyContactName ? el('span', { className: 'bk-err', text: errs.emergencyContactName }) : null
            ),
            el(
              'div',
              { className: 'bk-field' },
              el('label', { for: 'in-em-phone' }, 'Emergency contact phone', el('span', { className: 'bk-req', text: '*' })),
              el('input', {
                id: 'in-em-phone',
                type: 'tel',
                className: 'bk-input',
                placeholder: '(260) 555-0144',
                value: d.emergencyContactPhone,
                'aria-invalid': errs.emergencyContactPhone ? 'true' : undefined,
                onInput: e => {
                  d.emergencyContactPhone = e.target.value;
                  if (errs.emergencyContactPhone) delete errs.emergencyContactPhone;
                },
              }),
              errs.emergencyContactPhone ? el('span', { className: 'bk-err', text: errs.emergencyContactPhone }) : null
            )
          ),
          el(
            'div',
            { className: 'bk-field' },
            el('label', { for: 'in-booking-id', text: 'Upcoming appointment confirmation ID (optional)' }),
            el('input', {
              id: 'in-booking-id',
              type: 'text',
              className: 'bk-input',
              placeholder: 'Leave blank if you have not booked yet',
              value: d.bookingId,
              onInput: e => { d.bookingId = e.target.value; },
            })
          )
        )
      ),

      // Section 2: Skin Profile & Goals
      el(
        'div',
        { className: 'intake-section' },
        el(
          'div',
          { className: 'intake-section-head' },
          el('h4', { className: 'intake-section-title', text: 'Skin profile & at-home routine' }),
          el('span', { className: 'intake-section-num', text: '02 / 04' })
        ),
        el(
          'div',
          { className: 'bk-form' },
          el(
            'div',
            { className: 'bk-field' },
            el('span', { className: 'field-label', text: 'Primary skin type *' }),
            el(
              'div',
              { className: 'intake-choices', role: 'radiogroup', 'aria-label': 'Primary skin type' },
              ...SKIN_TYPES.map(t =>
                el('button', {
                  type: 'button',
                  className: 'intake-choice',
                  'aria-pressed': String(d.skinType === t),
                  text: t,
                  onClick: () => {
                    d.skinType = t;
                    if (errs.skinType) delete errs.skinType;
                    render();
                  },
                })
              )
            ),
            errs.skinType ? el('span', { className: 'bk-err', text: errs.skinType }) : null
          ),
          el(
            'div',
            { className: 'bk-field' },
            el('span', { className: 'field-label', text: 'Primary skincare goals (select all that apply) *' }),
            el(
              'div',
              { className: 'intake-choices', role: 'group', 'aria-label': 'Primary skincare goals' },
              ...SKIN_CONCERNS.map(c => {
                const active = d.skinConcerns.includes(c);
                return el('button', {
                  type: 'button',
                  className: 'intake-choice',
                  'aria-pressed': String(active),
                  text: c,
                  onClick: () => {
                    if (active) d.skinConcerns = d.skinConcerns.filter(x => x !== c);
                    else d.skinConcerns = d.skinConcerns.concat(c);
                    if (errs.skinConcerns) delete errs.skinConcerns;
                    render();
                  },
                });
              })
            ),
            errs.skinConcerns ? el('span', { className: 'bk-err', text: errs.skinConcerns }) : null
          ),
          el(
            'div',
            { className: 'bk-field' },
            el('label', { for: 'in-routine', text: 'Current skincare products or routine (optional)' }),
            el('textarea', {
              id: 'in-routine',
              className: 'bk-textarea',
              placeholder: 'Cleansers, serums, moisturizers, SPF, or brands you use at home (e.g. Face Reality, iS Clinical, Circadia)',
              value: d.currentRoutine,
              onInput: e => { d.currentRoutine = e.target.value; },
            })
          )
        )
      ),

      // Section 3: Health, Medications & Contraindications
      el(
        'div',
        { className: 'intake-section' },
        el(
          'div',
          { className: 'intake-section-head' },
          el('h4', { className: 'intake-section-title', text: 'Health & treatment safety' }),
          el('span', { className: 'intake-section-num', text: '03 / 04' })
        ),
        el(
          'div',
          { className: 'bk-form' },
          el(
            'div',
            { className: 'bk-form-row' },
            el(
              'div',
              { className: 'bk-field' },
              el('label', { for: 'in-allergies' }, 'Allergies & sensitivities', el('span', { className: 'bk-req', text: '*' })),
              el('textarea', {
                id: 'in-allergies',
                className: 'bk-textarea',
                placeholder: 'Ingredients, latex, fragrance, aspirin, nuts — or write “None”',
                value: d.allergies,
                'aria-invalid': errs.allergies ? 'true' : undefined,
                onInput: e => {
                  d.allergies = e.target.value;
                  if (errs.allergies) delete errs.allergies;
                },
              }),
              errs.allergies ? el('span', { className: 'bk-err', text: errs.allergies }) : null
            ),
            el(
              'div',
              { className: 'bk-field' },
              el('label', { for: 'in-meds' }, 'Current medications & supplements', el('span', { className: 'bk-req', text: '*' })),
              el('textarea', {
                id: 'in-meds',
                className: 'bk-textarea',
                placeholder: 'Prescriptions, topical actives, antibiotics — or write “None”',
                value: d.medications,
                'aria-invalid': errs.medications ? 'true' : undefined,
                onInput: e => {
                  d.medications = e.target.value;
                  if (errs.medications) delete errs.medications;
                },
              }),
              errs.medications ? el('span', { className: 'bk-err', text: errs.medications }) : null
            )
          ),
          el(
            'div',
            null,
            ...safetyQuestions.map(q =>
              el(
                'div',
                { className: 'intake-q-row' },
                el(
                  'div',
                  null,
                  el('p', { className: 'intake-q-text', text: q.label }),
                  errs[q.key] ? el('div', { className: 'bk-err', text: errs[q.key] }) : null
                ),
                el(
                  'div',
                  { className: 'waiver-yesno', role: 'radiogroup', 'aria-label': q.label },
                  ...['YES', 'NO'].map(choice =>
                    el('button', {
                      type: 'button',
                      className: 'waiver-choice',
                      'aria-pressed': String(d[q.key] === choice),
                      text: choice === 'YES' ? 'Yes' : 'No',
                      onClick: () => {
                        d[q.key] = choice;
                        if (errs[q.key]) delete errs[q.key];
                        render();
                      },
                    })
                  )
                )
              )
            )
          ),
          anyYes
            ? el(
                'div',
                { className: 'bk-field' },
                el('label', { for: 'in-clinical-notes', text: 'Brief details for your esthetician (optional)' }),
                el('textarea', {
                  id: 'in-clinical-notes',
                  className: 'bk-textarea',
                  placeholder: 'Share product names, dates, or notes so we can safely adjust your facial or peel',
                  value: d.clinicalNotes,
                  onInput: e => { d.clinicalNotes = e.target.value; },
                })
              )
            : null
        )
      ),

      // Section 4: Consent & Digital Signature
      el(
        'div',
        { className: 'intake-section' },
        el(
          'div',
          { className: 'intake-section-head' },
          el('h4', { className: 'intake-section-title', text: 'Consent & signature' }),
          el('span', { className: 'intake-section-num', text: '04 / 04' })
        ),
        el(
          'div',
          { className: 'bk-form' },
          el(
            'div',
            null,
            el(
              'label',
              { className: 'waiver-check-label', for: 'in-consent' },
              el('input', {
                id: 'in-consent',
                type: 'checkbox',
                checked: d.consentConfirmed === true,
                onChange: e => {
                  d.consentConfirmed = e.target.checked;
                  if (errs.consentConfirmed) delete errs.consentConfirmed;
                  render();
                },
              }),
              el('span', {
                text: 'I confirm the health and skincare information above is accurate, understand esthetics treatments are not medical care, and consent to receive personalized skincare services.',
              })
            ),
            errs.consentConfirmed ? el('div', { className: 'bk-err', text: errs.consentConfirmed }) : null
          ),
          el(
            'div',
            null,
            el(
              'label',
              { className: 'waiver-check-label', for: 'in-policy' },
              el('input', {
                id: 'in-policy',
                type: 'checkbox',
                checked: d.policyConfirmed === true,
                onChange: e => {
                  d.policyConfirmed = e.target.checked;
                  if (errs.policyConfirmed) delete errs.policyConfirmed;
                  render();
                },
              }),
              el('span', {
                text: 'I acknowledge the 24-hour cancellation policy (50% charge under 24 hours; full charge within 1 hour or for missed visits; services are non-refundable).',
              })
            ),
            errs.policyConfirmed ? el('div', { className: 'bk-err', text: errs.policyConfirmed }) : null
          ),
          el(
            'div',
            { className: 'bk-field' },
            el('label', { for: 'in-signer' }, 'Typed full legal name', el('span', { className: 'bk-req', text: '*' })),
            el('input', {
              id: 'in-signer',
              type: 'text',
              className: 'bk-input',
              placeholder: 'Type your full legal name',
              value: d.signerName,
              'aria-invalid': errs.signerName ? 'true' : undefined,
              onInput: e => {
                d.signerName = e.target.value;
                d.signerEdited = true;
                if (errs.signerName) delete errs.signerName;
              },
            }),
            errs.signerName ? el('span', { className: 'bk-err', text: errs.signerName }) : null
          ),
          el(
            'div',
            { className: 'sig-wrap' },
            el(
              'div',
              { className: 'sig-head' },
              el('span', { className: 'field-label', text: 'Draw signature *' }),
              clearSigBtn
            ),
            el(
              'div',
              { className: 'sig-canvas-box' + (errs.signature ? ' has-error' : '') },
              sigCanvas,
              el('div', { className: 'sig-baseline', 'aria-hidden': 'true' }),
              sigPlaceholder
            ),
            errs.signature ? el('span', { className: 'bk-err', text: errs.signature }) : null
          )
        )
      ),

      el(
        'div',
        { className: 'bk-actions' },
        el('span', { className: 'bk-hint', text: 'Takes ~2 minutes · Saved directly to your client profile' }),
        el('button', {
          type: 'submit',
          className: 'bk-btn-primary',
          disabled: state.intakeSubmitting,
          text: state.intakeSubmitting ? 'Submitting intake…' : 'Submit new client intake',
        })
      )
    );

    requestAnimationFrame(() => {
      if (document.body.contains(sigCanvas)) {
        mountSignaturePad(sigCanvas, sigPlaceholder, {
          getHasStroke: () => d.hasSignatureStroke,
          setHasStroke: v => { d.hasSignatureStroke = v; },
          getDataUrl: () => d.signatureDataUrl,
          setDataUrl: v => { d.signatureDataUrl = v; },
          clearError: () => { if (errs.signature) delete errs.signature; },
          onStrokeEnd: () => render(),
        });
      }
    });

    return el(
      'div',
      { className: 'booking-grid', role: 'tabpanel', 'aria-labelledby': 'bk-tab-intake' },
      el(
        'div',
        { className: 'booking-stage' },
        el('h3', { className: 'step-heading', text: 'New client skincare intake' }),
        el('p', {
          className: 'step-lead',
          text: 'Complete this form before your first visit so Carrie or Amber can customize your treatment and check for ingredient sensitivities.',
        }),
        form
      ),
      sidebar
    );
  }

  function renderBookTab() {
    let stageBody;
    if (state.initLoading) {
      stageBody = el(
        'div',
        { 'aria-busy': 'true', 'aria-label': 'Loading booking options' },
        el('div', { className: 'skeleton-row' }),
        el('div', { className: 'skeleton-row' }),
        el('div', { className: 'skeleton-row' })
      );
    } else if (state.initError) {
      stageBody = el(
        'div',
        { className: 'booking-banner is-error' },
        el('span', { text: state.initError }),
        el('button', {
          type: 'button',
          className: 'bk-btn-secondary',
          text: 'Try again',
          onClick: () => loadInit(),
        })
      );
    } else {
      let stepEl;
      if (state.step === 1) stepEl = renderStep1Service();
      else if (state.step === 2) stepEl = renderStep2DateTime();
      else if (state.step === 3) stepEl = renderStep3Details();
      else if (state.step === 4) stepEl = renderStep4Waiver();
      else stepEl = renderStep5Confirmed();

      stageBody = el('div', null, state.step <= 4 ? renderStepper() : null, stepEl);
    }

    return el(
      'div',
      { className: 'booking-grid', role: 'tabpanel', 'aria-labelledby': 'bk-tab-book' },
      el('div', { className: 'booking-stage' }, stageBody),
      renderSummaryRail()
    );
  }

  function renderCancelTab() {
    const matchedLocal = state.recentBookings.find(
      b =>
        state.cancelBookingId.trim() &&
        b.bookingId.toLowerCase() === state.cancelBookingId.trim().toLowerCase()
    );
    const localPolicy = matchedLocal
      ? Logic.computeCancellationPolicy(matchedLocal.startIso, new Date())
      : null;

    const form = el(
      'form',
      {
        className: 'bk-form',
        novalidate: true,
        onSubmit: e => {
          e.preventDefault();
          if (!state.cancelBookingId.trim()) {
            state.cancelError = 'Please enter your booking confirmation ID.';
            render();
            return;
          }
          if (!state.cancelToken.trim() && !state.cancelEmail.trim()) {
            state.cancelError = 'Enter your confirmation email or cancellation token.';
            render();
            return;
          }
          state.cancelError = '';
          state.cancelConfirmOpen = true;
          render();
        },
      },
      state.cancelError
        ? el('div', { className: 'booking-banner is-error', role: 'alert', text: state.cancelError })
        : null,
      state.cancelSuccess
        ? el('div', { className: 'booking-banner is-success', role: 'status', text: state.cancelSuccess })
        : null,
      el(
        'div',
        { className: 'bk-field' },
        el('label', { for: 'cn-id' }, 'Booking confirmation ID', el('span', { className: 'bk-req', text: '*' })),
        el('input', {
          id: 'cn-id',
          type: 'text',
          className: 'bk-input',
          placeholder: 'e.g. BK-1042 or reference from your email',
          value: state.cancelBookingId,
          onInput: e => {
            state.cancelBookingId = e.target.value;
            state.cancelConfirmOpen = false;
          },
        })
      ),
      el(
        'div',
        { className: 'bk-form-row' },
        el(
          'div',
          { className: 'bk-field' },
          el('label', { for: 'cn-email', text: 'Email used to book' }),
          el('input', {
            id: 'cn-email',
            type: 'email',
            className: 'bk-input',
            placeholder: 'jane@example.com',
            value: state.cancelEmail,
            onInput: e => {
              state.cancelEmail = e.target.value;
              state.cancelConfirmOpen = false;
            },
          })
        ),
        el(
          'div',
          { className: 'bk-field' },
          el('label', { for: 'cn-token', text: 'Cancellation token (optional)' }),
          el('input', {
            id: 'cn-token',
            type: 'text',
            className: 'bk-input',
            placeholder: 'From your confirmation email link',
            value: state.cancelToken,
            onInput: e => {
              state.cancelToken = e.target.value;
              state.cancelConfirmOpen = false;
            },
          })
        )
      ),
      el(
        'div',
        { className: 'bk-field' },
        el('label', { for: 'cn-reason', text: 'Reason (optional)' }),
        el('input', {
          id: 'cn-reason',
          type: 'text',
          className: 'bk-input',
          placeholder: 'Need to reschedule, illness, etc.',
          value: state.cancelReason,
          onInput: e => {
            state.cancelReason = e.target.value;
          },
        })
      ),
      state.cancelConfirmOpen
        ? el(
            'div',
            { className: 'cancel-confirm-box', role: 'alertdialog', 'aria-label': 'Confirm cancellation' },
            el('p', {
              text:
                'Cancel appointment ' +
                state.cancelBookingId.trim() +
                (matchedLocal
                  ? ' (' + matchedLocal.serviceName + ' on ' + formatFriendlyDate(matchedLocal.date) + ' at ' + matchedLocal.slotLabel + ')'
                  : '') +
                '? ' +
                (localPolicy
                  ? localPolicy.summary
                  : 'Cancellations with less than 24 hours’ notice may incur a 50% fee.'),
            }),
            el(
              'div',
              { className: 'bk-actions bk-actions-tight' },
              el('button', {
                type: 'button',
                className: 'bk-btn-secondary',
                disabled: state.cancelSubmitting,
                text: 'Keep appointment',
                onClick: () => {
                  state.cancelConfirmOpen = false;
                  render();
                },
              }),
              el('button', {
                type: 'button',
                className: 'bk-btn-danger',
                disabled: state.cancelSubmitting,
                text: state.cancelSubmitting ? 'Cancelling…' : 'Yes, cancel appointment',
                onClick: () => submitCancellation(),
              })
            )
          )
        : el(
            'div',
            { className: 'bk-actions' },
            el('span', { className: 'bk-hint', text: 'You’ll be asked to confirm before your slot is released.' }),
            el('button', {
              type: 'submit',
              className: 'bk-btn-primary',
              text: 'Review cancellation',
            })
          )
    );

    const recentSection = el(
      'aside',
      { className: 'booking-summary' },
      el('h3', { className: 'booking-summary-title', text: 'Cancellation policy' }),
      el('p', {
        className: 'bk-hint',
        text:
          'Please give at least 24 hours’ notice to cancel or reschedule at no charge. Cancellations under 24 hours incur a 50% charge; cancellations within 1 hour and missed visits are charged in full.',
      }),
      state.recentBookings.length > 0
        ? el(
            'div',
            { className: 'bk-recent-wrap' },
            el('span', { className: 'field-label', text: 'Booked on this device' }),
            ...state.recentBookings.slice(0, 4).map(rec =>
              el(
                'div',
                { className: 'bk-recent-item' },
                el(
                  'div',
                  null,
                  el('strong', { text: rec.serviceName + ' · ' + rec.bookingId }),
                  el('small', {
                    text:
                      formatFriendlyDate(rec.date) +
                      ' at ' +
                      rec.slotLabel +
                      ' · ' +
                      (rec.status === 'CANCELLED' ? 'Cancelled' : 'Confirmed'),
                  })
                ),
                rec.status !== 'CANCELLED'
                  ? el('button', {
                      type: 'button',
                      className: 'bk-link-btn',
                      text: 'Select',
                      onClick: () => {
                        state.cancelBookingId = rec.bookingId;
                        state.cancelToken = rec.cancelToken || '';
                        state.cancelEmail = rec.clientEmail || '';
                        state.cancelError = '';
                        state.cancelSuccess = '';
                        state.cancelConfirmOpen = false;
                        render();
                      },
                    })
                  : null
              )
            )
          )
        : null
    );

    return el(
      'div',
      { className: 'bk-two-col', role: 'tabpanel', 'aria-labelledby': 'bk-tab-cancel' },
      el(
        'div',
        { className: 'booking-stage' },
        el('h3', { className: 'step-heading', text: 'Self-cancellation' }),
        el('p', {
          className: 'step-lead',
          text: 'Enter your booking confirmation ID and email (or use the link from your confirmation email) to release your appointment.',
        }),
        form
      ),
      recentSection
    );
  }

  function renderScheduleTab() {
    const safeEmbedUrl = Logic.validateSafeUrl(
      state.config && state.config.adminCalendarEmbedUrl,
      {
        allowedHosts: ['calendar.google.com'],
        requiredPathPrefix: '/calendar/embed',
      }
    );

    const rosterCards = el(
      'div',
      { className: 'staff-roster-grid' },
      ...state.staff.map(member =>
        el(
          'div',
          { className: 'staff-card' },
          el('strong', { text: member.name }),
          el('span', {
            text:
              'ID ' +
              member.staffId +
              ' · ' +
              (member.scheduleMode === 'OPEN_EVENT' ? 'Open event availability' : 'Fixed studio schedule'),
          })
        )
      )
    );

    const liveAvailabilityChecker = el(
      'div',
      { className: 'booking-stage' },
      el('h3', { className: 'step-heading', text: 'Daily open slots overview' }),
      el('p', {
        className: 'step-lead',
        text: 'Inspect live open times returned by Google Apps Script for any team member, service, and date.',
      }),
      el(
        'div',
        { className: 'bk-form-row bk-mb-18' },
        el(
          'div',
          { className: 'bk-field' },
          el('label', { for: 'sch-staff', text: 'Team member' }),
          el(
            'select',
            {
              id: 'sch-staff',
              className: 'bk-input',
              onChange: e => {
                state.scheduleStaffId = e.target.value;
                loadScheduleSlots();
              },
            },
            ...state.staff.map(m =>
              el('option', {
                value: m.staffId,
                selected: state.scheduleStaffId === m.staffId,
                text: m.name + ' (' + m.scheduleMode + ')',
              })
            )
          )
        ),
        el(
          'div',
          { className: 'bk-field' },
          el('label', { for: 'sch-service', text: 'Treatment duration' }),
          el(
            'select',
            {
              id: 'sch-service',
              className: 'bk-input',
              onChange: e => {
                state.scheduleServiceId = e.target.value;
                loadScheduleSlots();
              },
            },
            ...state.services.map(s =>
              el('option', {
                value: s.serviceId,
                selected: state.scheduleServiceId === s.serviceId,
                text: s.name + ' (' + s.durationMins + ' min)',
              })
            )
          )
        )
      ),
      el(
        'div',
        { className: 'date-bar bk-mb-16' },
        el(
          'label',
          { className: 'date-input-wrap' },
          'Schedule date',
          el('input', {
            type: 'date',
            className: 'date-input',
            value: state.scheduleDate,
            min: getTodayDateStr(),
            max: getMaxDateStr(),
            'aria-label': 'Staff schedule date',
            onChange: e => {
              if (e.target.value) {
                state.scheduleDate = e.target.value;
                loadScheduleSlots();
              }
            },
          })
        ),
        el('button', {
          type: 'button',
          className: 'bk-btn-secondary',
          text: 'Refresh availability',
          onClick: () => loadScheduleSlots(),
        })
      ),
      state.scheduleSlotsLoading
        ? el(
            'div',
            { className: 'skeleton-grid', 'aria-busy': 'true' },
            ...Array.from({ length: 6 }, () => el('div', { className: 'skeleton-bar' }))
          )
        : state.scheduleSlotsError
        ? el('div', { className: 'booking-banner is-error', text: state.scheduleSlotsError })
        : state.scheduleSlots.length === 0
        ? el('div', {
            className: 'bk-empty',
            text: 'No remaining open slots on ' + formatFriendlyDate(state.scheduleDate) + '.',
          })
        : el(
            'div',
            { className: 'slot-grid' },
            ...state.scheduleSlots.map(slot =>
              el('button', {
                type: 'button',
                className: 'slot-btn',
                text: slot.label,
                title: 'Book this slot',
                onClick: () => {
                  state.tab = 'book';
                  state.selectedServiceId = state.scheduleServiceId;
                  state.selectedStaffId = state.scheduleStaffId;
                  state.selectedDate = state.scheduleDate;
                  state.selectedSlot = slot;
                  state.step = 3;
                  render();
                },
              })
            )
          )
    );

    const calendarBlock = safeEmbedUrl
      ? el(
          'div',
          { className: 'calendar-frame-wrap' },
          el(
            'div',
            { className: 'calendar-bar' },
            el(
              'div',
              null,
              el('h3', { text: 'Live staff calendar' }),
              el('p', {
                className: 'bk-hint',
                text: 'Sign into your studio Google account (or set calendar sharing to public) to view events inline.',
              })
            ),
            el('a', {
              className: 'bk-link-btn',
              href: safeEmbedUrl,
              target: '_blank',
              rel: 'noopener noreferrer',
              text: 'Open in Google Calendar ↗',
            })
          ),
          el('iframe', {
            className: 'calendar-iframe',
            src: safeEmbedUrl,
            title: 'Staff schedule calendar',
            loading: 'lazy',
            referrerPolicy: 'no-referrer',
          })
        )
      : el(
          'div',
          { className: 'booking-stage' },
          el('h3', { className: 'step-heading', text: 'Staff calendar embed' }),
          el('p', {
            className: 'bk-hint',
            text: 'Add your Google Calendar embed URL to adminCalendarEmbedUrl in your Google Apps Script Config tab to display the live team calendar here.',
          })
        );

    return el(
      'div',
      { className: 'schedule-shell', role: 'tabpanel', 'aria-labelledby': 'bk-tab-schedule' },
      rosterCards,
      calendarBlock,
      liveAvailabilityChecker
    );
  }

  function render() {
    root.textContent = '';
    root.append(renderHeader());

    if (state.isPreview) {
      root.append(
        el(
          'div',
          { className: 'booking-banner' },
          el('span', {
            text: 'Preview mode active — set BOOKING_API_URL in booking-config.js to connect your live Google Apps Script backend.',
          })
        )
      );
    }

    if (state.tab === 'book') root.append(renderBookTab());
    else if (state.tab === 'intake') root.append(renderIntakeTab());
    else if (state.tab === 'cancel') root.append(renderCancelTab());
    else root.append(renderScheduleTab());
  }

  // Public hook so existing Services catalog or page buttons can jump directly into booking with an optional pre-selected service name
  window.openBookingModule = function (opts) {
    const options = opts || {};
    state.tab = options.tab || 'book';
    if (options.serviceName && state.services.length > 0) {
      const target = String(options.serviceName).toLowerCase();
      const match =
        state.services.find(s => s.name.toLowerCase() === target) ||
        state.services.find(s => s.name.toLowerCase().includes(target) || target.includes(s.name.toLowerCase()));
      if (match) {
        selectService(match.serviceId, true);
      } else {
        state.step = 1;
        render();
      }
    } else {
      render();
      if (state.tab === 'schedule') loadScheduleSlots();
    }
    const section = document.getElementById('booking');
    if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  loadInit();
})();
