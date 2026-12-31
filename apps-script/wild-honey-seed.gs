/**
 * Wild Honey Spa — Complete Google Apps Script Setup & New Client Intake Handler
 *
 * HOW TO UPDATE YOUR APPS SCRIPT PROJECT:
 * 1. Open your Google Apps Script editor (Extensions -> Apps Script from your booking Sheet).
 * 2. Create a new file (e.g., WildHoneySetup.gs) and paste this entire file.
 * 3. In your existing doPost(e) router, add this one case inside your action switch/if block:
 *
 *      case 'submitIntake':
 *        return jsonResponse_({ ok: true, data: handleSubmitIntake_(body) });
 *
 *    (Or if your existing code uses `if (action === 'submitWaiver') { ... }`, add:
 *      if (action === 'submitIntake') {
 *        return jsonOut({ ok: true, data: handleSubmitIntake_(body) });
 *      }
 *    )
 * 4. Run `setupWildHoneySpa()` once from the Apps Script editor to populate:
 *    - Config (Wild Honey Spa branding, honey accent #895120, Indiana timezone, preserves adminCalendarEmbedUrl)
 *    - Staff (Carrie Mills + Amber Fultz)
 *    - Services (all 78 Wild Honey Spa services & prices from the website)
 *    - WaiverFields (booking-attached digital waiver questions)
 *    - ClientIntakes (standalone New Client Intake sheet ready for `submitIntake` POSTs)
 * 5. Deploy -> Manage deployments -> Edit -> New version -> Deploy (keeps your same /exec URL!).
 */

function setupWildHoneySpa() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const existingEmbedUrl = readExistingConfigValue_(ss, 'adminCalendarEmbedUrl') || '';

  // 1. Config sheet
  const configRows = [
    ['key', 'value'],
    ['businessName', 'Wild Honey Spa'],
    ['logoUrl', 'assets/logo-1.png'],
    ['primaryColor', '#895120'],
    ['timezone', 'America/Indiana/Indianapolis'],
    ['leadTimeHours', 2],
    ['maxDaysAhead', 60],
    ['slotIntervalMins', 30],
    ['adminCalendarEmbedUrl', existingEmbedUrl],
  ];
  writeSheetRows_(ss, 'Config', configRows);

  // 2. Staff sheet
  const staffRows = [
    ['staffId', 'name', 'scheduleMode', 'calendarId', 'active'],
    ['S1', 'Carrie Mills', 'FIXED', '', true],
    ['S2', 'Amber Fultz', 'OPEN_EVENT', '', true],
  ];
  writeSheetRows_(ss, 'Staff', staffRows);

  // 3. Services sheet — Every Wild Honey Spa service from index.html
  const serviceRows = [
    ['serviceId', 'name', 'durationMins', 'bufferMins', 'price', 'requiresWaiver', 'staffIds', 'active'],
    // Consultations
    ['SV01', 'Skincare Consult', 30, 10, 15, false, 'S1,S2', true],
    // Signature Facials
    ['SV02', 'Wild Honey Facial', 90, 15, 185, true, 'S1', true],
    ['SV03', 'Vita Glow Facial', 60, 15, 135, true, 'S1,S2', true],
    ['SV04', 'Champagne Facial', 60, 15, 135, true, 'S1,S2', true],
    ['SV05', 'Hydrating Lactic Acid Peel Facial', 60, 15, 135, true, 'S1,S2', true],
    ['SV06', 'Firming Peptide Facial', 60, 15, 135, true, 'S1,S2', true],
    ['SV07', 'CBD Facial', 60, 15, 135, true, 'S1,S2', true],
    ['SV08', 'Back Facial', 60, 15, 135, true, 'S1,S2', true],
    ['SV09', 'Custom Facial', 60, 15, 105, true, 'S1,S2', true],
    ['SV10', 'Male Facial', 60, 15, 105, true, 'S1,S2', true],
    ['SV11', 'Acne Facial', 60, 15, 105, true, 'S1,S2', true],
    ['SV12', 'Teen Facial (Ages 13-19)', 50, 15, 105, true, 'S1,S2', true],
    ['SV13', 'Fire & Ice Facial', 60, 15, 105, true, 'S1,S2', true],
    ['SV14', 'Kid Facial (12 & under)', 30, 10, 75, true, 'S1,S2', true],
    ['SV15', 'Custom Facial and 30 Minute Massage Combo', 90, 15, 140, true, 'S1', true],
    ['SV16', 'Custom Lymphatic Drainage Facial', 75, 15, 150, true, 'S1', true],
    // Dermaplaning
    ['SV17', 'Dermaplane', 30, 10, 60, true, 'S1,S2', true],
    ['SV18', 'Dermaplane Facial', 60, 15, 105, true, 'S1,S2', true],
    ['SV19', 'Dermaplane & Signature Facial', 75, 15, 185, true, 'S1,S2', true],
    // HydroJelly Masks
    ['SV20', 'HydroJelly Mask Dermaplane Facial', 60, 15, 125, true, 'S1,S2', true],
    ['SV21', 'HydroJelly Mask Microdermabrasion Facial', 60, 15, 125, true, 'S1,S2', true],
    ['SV22', 'HydroJelly Mask Custom Facial', 60, 15, 125, true, 'S1,S2', true],
    // Microdermabrasion
    ['SV23', 'Microdermabrasion Facial', 60, 15, 105, true, 'S1', true],
    ['SV24', 'Microderm & Chemical Peel', 60, 15, 160, true, 'S1', true],
    // Microneedling
    ['SV25', 'Microneedle Consult', 30, 10, 15, false, 'S1', true],
    ['SV26', 'Face Microneedle', 75, 15, 175, true, 'S1', true],
    ['SV27', 'Face & Neck Microneedle', 90, 15, 225, true, 'S1', true],
    ['SV28', 'Chest Microneedle', 75, 15, 225, true, 'S1', true],
    ['SV29', 'Stomach Microneedle', 90, 15, 275, true, 'S1', true],
    ['SV30', 'Face, Neck & Chest Microneedle', 105, 15, 375, true, 'S1', true],
    // Skin Classic
    ['SV31', 'Thread Vein (Face Only)', 45, 15, 150, true, 'S1', true],
    ['SV32', 'Milia Removal', 45, 15, 150, true, 'S1', true],
    ['SV33', 'Age Spot Treatment', 45, 15, 150, true, 'S1', true],
    ['SV34', 'Broken Capillaries Treatment', 45, 15, 150, true, 'S1', true],
    ['SV35', 'Hyperplasia Treatment (sebaceous hyperplasia)', 45, 15, 150, true, 'S1', true],
    ['SV36', 'Skin Tag Removal', 45, 15, 150, true, 'S1', true],
    ['SV37', 'Hyperpigmentation Treatment', 45, 15, 150, true, 'S1', true],
    ['SV38', 'Cherry Angioma Removal', 45, 15, 150, true, 'S1', true],
    // Lashes & Brows
    ['SV39', 'Eyebrow Tint', 20, 10, 25, false, 'S1,S2', true],
    ['SV40', 'Lash Tint', 25, 10, 25, true, 'S1,S2', true],
    ['SV41', 'Brow Lamination', 45, 10, 75, true, 'S1,S2', true],
    // Waxing
    ['SV42', 'Full Leg Wax', 60, 10, 99, true, 'S1,S2', true],
    ['SV43', 'Brazilian Wax', 45, 10, 74, true, 'S1,S2', true],
    ['SV44', 'Back Wax (Full)', 45, 10, 75, true, 'S1,S2', true],
    ['SV45', 'Chest Wax (Full)', 45, 10, 75, true, 'S1,S2', true],
    ['SV46', 'Extended Bikini Wax', 35, 10, 58, true, 'S1,S2', true],
    ['SV47', 'Upper Leg & Bikini Wax', 45, 10, 58, true, 'S1,S2', true],
    ['SV48', 'Half Chest Wax', 30, 10, 55, true, 'S1,S2', true],
    ['SV49', 'Half Back Wax', 30, 10, 55, true, 'S1,S2', true],
    ['SV50', 'Lower Leg & Knee Wax', 35, 10, 50, true, 'S1,S2', true],
    ['SV51', 'Bikini Wax', 25, 10, 40, true, 'S1,S2', true],
    ['SV52', 'Underarm Wax', 20, 10, 30, true, 'S1,S2', true],
    ['SV53', 'Brow Wax', 15, 5, 20, false, 'S1,S2', true],
    ['SV54', 'Chin Wax', 15, 5, 20, false, 'S1,S2', true],
    ['SV55', 'Lip Wax', 15, 5, 15, false, 'S1,S2', true],
    ['SV56', 'Nose Wax', 15, 5, 15, false, 'S1,S2', true],
    // Peels, Threading & Tanning
    ['SV57', 'Chemical Peel', 45, 15, 95, true, 'S1,S2', true],
    ['SV58', 'Eyebrow Threading', 15, 5, 20, false, 'S1,S2', true],
    ['SV59', 'Lip Threading', 15, 5, 15, false, 'S1,S2', true],
    ['SV60', 'Spray Tan', 30, 15, 40, true, 'S2', true],
    // Massage (45 / 60 / 90 min)
    ['SV61', 'Deep Tissue Massage (45 min)', 45, 15, 75, true, 'S1', true],
    ['SV62', 'Deep Tissue Massage (60 min)', 60, 15, 95, true, 'S1', true],
    ['SV63', 'Deep Tissue Massage (90 min)', 90, 15, 125, true, 'S1', true],
    ['SV64', 'Sport Massage (45 min)', 45, 15, 70, true, 'S1', true],
    ['SV65', 'Sport Massage (60 min)', 60, 15, 90, true, 'S1', true],
    ['SV66', 'Sport Massage (90 min)', 90, 15, 120, true, 'S1', true],
    ['SV67', 'Prenatal Massage (45 min)', 45, 15, 70, true, 'S1', true],
    ['SV68', 'Prenatal Massage (60 min)', 60, 15, 90, true, 'S1', true],
    ['SV69', 'Prenatal Massage (90 min)', 90, 15, 120, true, 'S1', true],
    ['SV70', 'Himalayan Hot Stone Massage (45 min)', 45, 15, 75, true, 'S1', true],
    ['SV71', 'Himalayan Hot Stone Massage (60 min)', 60, 15, 95, true, 'S1', true],
    ['SV72', 'Himalayan Hot Stone Massage (90 min)', 90, 15, 125, true, 'S1', true],
    ['SV73', 'Lymphatic Drainage Massage (45 min)', 45, 15, 75, true, 'S1', true],
    ['SV74', 'Lymphatic Drainage Massage (60 min)', 60, 15, 95, true, 'S1', true],
    ['SV75', 'Lymphatic Drainage Massage (90 min)', 90, 15, 125, true, 'S1', true],
    ['SV76', 'Therapeutic Swedish Massage (45 min)', 45, 15, 65, true, 'S1', true],
    ['SV77', 'Therapeutic Swedish Massage (60 min)', 60, 15, 85, true, 'S1', true],
    ['SV78', 'Therapeutic Swedish Massage (90 min)', 90, 15, 115, true, 'S1', true],
  ];
  writeSheetRows_(ss, 'Services', serviceRows);

  // 4. WaiverFields sheet (booking-attached digital waiver)
  const waiverRows = [
    ['order', 'title', 'body', 'type', 'required'],
    [1, 'Health & Allergies', 'Please list any allergies, skin sensitivities, medications, or conditions we should know about (or write None).', 'TEXT', false],
    [2, 'Retinoids & Recent Exfoliation', 'Have you used prescription retinoids (Retin-A, Accutane, tretinoin) or had a chemical peel or laser treatment within the past 14 days?', 'YES_NO', true],
    [3, 'Pregnancy or Nursing', 'Are you currently pregnant, nursing, or trying to conceive?', 'YES_NO', true],
    [4, 'Cancellation Policy', 'I understand Wild Honey Spa requires at least 24 hours notice to cancel or reschedule. Cancellations under 24 hours incur a 50% charge; cancellations within 1 hour and missed visits are charged in full. Services are non-refundable.', 'CHECKBOX', true],
    [5, 'Release of Liability', 'I confirm the information provided is accurate and consent to receive the booked skincare or spa treatment at Wild Honey Spa.', 'CHECKBOX', true],
  ];
  writeSheetRows_(ss, 'WaiverFields', waiverRows);

  // 5. ClientIntakes sheet (standalone New Client Intake form submissions)
  ensureClientIntakesSheet_(ss);

  Logger.log('Wild Honey Spa setup complete: 2 estheticians, 78 services, 5 waiver fields, and ClientIntakes sheet.');
}

/**
 * POST handler for action: "submitIntake"
 * Call this from your doPost(e) router when body.action === 'submitIntake'.
 */
function handleSubmitIntake_(body) {
  const clientName = String(body.clientName || '').trim();
  const clientEmail = String(body.clientEmail || '').trim();
  const clientPhone = String(body.clientPhone || '').trim();
  const signerName = String(body.signerName || '').trim();
  const signatureDataUrl = String(body.signatureDataUrl || '');

  if (!clientName || !clientEmail || !clientPhone) {
    throw new Error('Client name, email, and phone are required.');
  }
  if (!signerName || signatureDataUrl.indexOf('data:image/png;base64,') !== 0) {
    throw new Error('Typed full legal name and drawn signature are required.');
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ensureClientIntakesSheet_(ss);
  const intakeId = 'IN-' + Utilities.getUuid().slice(0, 8).toUpperCase();
  const submittedAtIso = new Date().toISOString();

  // Store signature PNG in Drive so sheet cells never hit the 50,000-char limit
  const signatureFileUrl = saveSignatureToDrive_(signatureDataUrl, intakeId + '-' + clientName);

  const skinConcerns = Array.isArray(body.skinConcerns)
    ? body.skinConcerns.map(String).join(', ')
    : String(body.skinConcerns || '');

  sheet.appendRow([
    intakeId,
    submittedAtIso,
    String(body.bookingId || '').trim(),
    clientName,
    clientEmail,
    clientPhone,
    String(body.dateOfBirth || '').trim(),
    String(body.emergencyContactName || '').trim(),
    String(body.emergencyContactPhone || '').trim(),
    String(body.skinType || '').trim(),
    skinConcerns,
    String(body.currentRoutine || '').trim(),
    String(body.allergies || '').trim(),
    String(body.medications || '').trim(),
    String(body.recentActives || '').trim(),
    String(body.pregnantOrNursing || '').trim(),
    String(body.recentProcedures || '').trim(),
    String(body.medicalContraindications || '').trim(),
    String(body.clinicalNotes || '').trim(),
    Boolean(body.consentConfirmed),
    Boolean(body.policyConfirmed),
    signerName,
    signatureFileUrl,
  ]);

  return {
    intakeId: intakeId,
    submittedAtIso: submittedAtIso,
    clientName: clientName,
    signatureFileUrl: signatureFileUrl,
  };
}

function ensureClientIntakesSheet_(ss) {
  let sheet = ss.getSheetByName('ClientIntakes');
  if (!sheet) {
    sheet = ss.insertSheet('ClientIntakes');
  }
  if (sheet.getLastRow() === 0) {
    const headers = [
      'intakeId',
      'submittedAtIso',
      'bookingId',
      'clientName',
      'clientEmail',
      'clientPhone',
      'dateOfBirth',
      'emergencyContactName',
      'emergencyContactPhone',
      'skinType',
      'skinConcerns',
      'currentRoutine',
      'allergies',
      'medications',
      'recentActives',
      'pregnantOrNursing',
      'recentProcedures',
      'medicalContraindications',
      'clinicalNotes',
      'consentConfirmed',
      'policyConfirmed',
      'signerName',
      'signatureFileUrl',
    ];
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function saveSignatureToDrive_(signatureDataUrl, label) {
  try {
    const base64 = signatureDataUrl.split(',')[1];
    const bytes = Utilities.base64Decode(base64);
    const safeLabel = String(label || 'signature').replace(/[^a-zA-Z0-9-_]+/g, '_').slice(0, 60);
    const blob = Utilities.newBlob(bytes, 'image/png', safeLabel + '.png');

    const folderName = 'Wild Honey Spa Signatures';
    const folders = DriveApp.getFoldersByName(folderName);
    const folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(folderName);
    const file = folder.createFile(blob);
    return file.getUrl();
  } catch (err) {
    // Fallback if DriveApp scope has not been authorized yet
    return 'SIGNED_PNG_RECEIVED';
  }
}

function readExistingConfigValue_(ss, key) {
  const sheet = ss.getSheetByName('Config');
  if (!sheet) return '';
  const values = sheet.getDataRange().getValues();
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][0]).trim() === key) {
      return String(values[i][1] || '').trim();
    }
  }
  return '';
}

function writeSheetRows_(ss, name, rows) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  sheet.clearContents();
  sheet.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
  sheet.setFrozenRows(1);
}
