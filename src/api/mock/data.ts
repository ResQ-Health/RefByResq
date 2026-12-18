// Example data for mock mode. Every name is invented. Shapes follow contract.ts exactly.
import type { Clinician, Referral, ReferralV3, ClinicianAppointment, ClinicalCatalog, CentreOption, CentreService, WorkingDay } from '../../contract/contract';

const now = Date.now();
const day = 86_400_000;
const iso = (offsetDays: number, hour = 10) => {
  const d = new Date(now + offsetDays * day);
  d.setUTCHours(hour - 1, 0, 0, 0); // Lagos is UTC+1
  return d.toISOString();
};
const ymd = (offsetDays: number) => iso(offsetDays).slice(0, 10);

export const mockDoctor: Clinician = {
  id: 'usr_mock01',
  email: 'adaeze.nwosu@example.com',
  user_type: 'Clinician',
  fullname: 'Adaeze Nwosu',
  specialty: 'Family Medicine',
  licenseNumber: 'MDCN-00000-EX',
  phoneNumber: '+2348030000000',
  practiceName: 'Example Family Clinic',
  practiceAddress: 'Example Street, Ikeja, Lagos',
  practiceStatus: 'Online',
  isVerified: true,
  email_verified: true,
  authProvider: 'local',
  full_name: 'Adaeze Nwosu',
  license_number: 'MDCN-00000-EX',
  phone_number: '+2348030000000',
  practice_name: 'Example Family Clinic',
  practice_address: 'Example Street, Ikeja, Lagos',
  practice_status: 'Online',
};

export const mockCatalog: ClinicalCatalog = {
  bodyPartLimits: { 'CT Scan (Computed Tomography)': 4, 'MRI Scan (Magnetic Resonance Imaging)': 3, 'Ultrasound (US)': 3, 'X-Ray': 6, 'Mammography': 2 },
  scanTypes: [
    'CT Scan (Computed Tomography)', 'MRI Scan (Magnetic Resonance Imaging)', 'Ultrasound (US)', 'X-Ray',
    'Mammography', 'Fluoroscopy', 'Nuclear Medicine', 'PET/CT Scan',
  ],
  bodyParts: [
    'Abdomen', 'Abdomen and Pelvis', 'Ankle', 'Brain', 'Breast', 'Cervical Spine', 'Chest', 'Elbow', 'Face and Sinuses',
    'Femur', 'Foot', 'Forearm', 'Hand', 'Heart', 'Hip', 'Kidneys, Ureters and Bladder', 'Knee', 'Liver', 'Lumbar Spine',
    'Neck', 'Obstetric', 'Orbits', 'Pelvis', 'Prostate', 'Scrotum', 'Shoulder', 'Skull', 'Thoracic Spine', 'Thyroid',
    'Tibia and Fibula', 'Whole Body', 'Wrist',
  ],
  contrastOptions: ['With Contrast', 'Without Contrast', 'Not Specified'],
};

function referral(p: Partial<Referral> & Partial<Pick<ReferralV3, 'bodyParts' | 'services' | 'bookingEvents' | 'centreRequest'>> & Pick<Referral, 'referralId' | 'patientName' | 'scanType' | 'bodyPart'>): Referral {
  return {
    _id: p.referralId.toLowerCase(),
    doctorEmail: mockDoctor.email,
    doctorName: mockDoctor.fullname,
    doctorSpecialty: mockDoctor.specialty,
    doctorPractice: mockDoctor.practiceName,
    patientEmail: '',
    patientPhone: '',
    patientGender: '',
    patientDob: '',
    patientAddress: '',
    contrastOption: 'Not Specified',
    clinicalNote: '',
    priority: 'Routine',
    facilityId: '',
    providerId: '',
    serviceId: '',
    facilityName: 'Patient Choice (Open Referral)',
    facilityAddress: '',
    facilityPrice: 0,
    slot: { date: '', time: '', display: '' },
    status: 'Submitted',
    paymentStatus: 'Pending',
    referralLink: `https://patient.example.invalid/?referralId=${p.referralId}`,
    patientAppointmentId: '',
    patientSyncStatus: 'Synced',
    patientSyncError: '',
    clinicianAppointmentId: '',
    clinicianSyncStatus: 'Synced',
    clinicianSyncError: '',
    createdAt: iso(-1),
    updatedAt: iso(-1),
    ...p,
  };
}

export const mockReferrals: Referral[] = [
  referral({ referralId: 'REF-EX-0001', patientName: 'Amaka Obi', patientEmail: 'amaka.obi@example.com', patientGender: 'Female', patientDob: '1986-03-14', clinicalNote: 'Low back pain radiating to the left leg for 6 weeks. Query disc prolapse.', scanType: 'MRI Scan (Magnetic Resonance Imaging)', bodyPart: 'Lumbar Spine', facilityName: 'Harbour Point Diagnostics', facilityPrice: 185000, slot: { date: ymd(0), time: '10:30 AM', display: 'Today at 10:30 am' }, status: 'Confirmed', paymentStatus: 'Paid', paymentDetails: { method: 'Card', reference: 'PSK-EX-01', paidAt: iso(-1) }, createdAt: iso(-2), patientPhone: '+2348030000011' }),
  referral({ referralId: 'REF-EX-0002', patientName: 'Chidi Okafor', patientGender: 'Male', patientDob: '1979-11-02', clinicalNote: 'Recurrent headaches with visual aura. Rule out space-occupying lesion.', scanType: 'MRI Scan (Magnetic Resonance Imaging)', bodyPart: 'Brain', contrastOption: 'With Contrast', facilityName: 'Marina Scan Centre', facilityPrice: 210000, slot: { date: ymd(2), time: '9:00 AM', display: 'Thu at 9:00 am' }, status: 'Booking in Progress', paymentStatus: 'Pending', createdAt: iso(-3), patientPhone: '+2348030000012' }),
  referral({ referralId: 'REF-EX-0003', patientName: 'Tunde Adeyemi', patientPhone: '+2348030000013', patientGender: 'Male', patientDob: '1992-07-21', clinicalNote: 'Pelvic pain, query varicocele.', scanType: 'Ultrasound (US)', bodyPart: 'Pelvis', createdAt: iso(-2), patientEmail: 'tunde@example.com' }),
  referral({ referralId: 'REF-EX-0004', patientName: 'Halima Bello', patientPhone: '+2348030000014', patientGender: 'Female', patientDob: '1968-01-30', clinicalNote: 'Persistent cough 4 weeks, weight loss, upper abdominal pain. Smoker 20 pack-years. Stage chest and abdomen.', scanType: 'CT Scan (Computed Tomography)', bodyPart: 'Chest and Abdomen', bodyParts: ['Chest', 'Abdomen'], services: [{ serviceId: 'prov-northgate-ct', name: 'CT Scan', bodyPart: 'Chest', price: 47500 }, { serviceId: 'prov-northgate-ct', name: 'CT Scan', bodyPart: 'Abdomen', price: 47500 }], contrastOption: 'Without Contrast', priority: 'Urgent', facilityName: 'Northgate Imaging', facilityPrice: 95000, slot: { date: ymd(1), time: '2:00 PM', display: 'Tomorrow at 2:00 pm' }, status: 'Booking in Progress', clinicianSyncStatus: 'Failed', patientSyncStatus: 'Failed', clinicianSyncError: 'Centre did not respond', createdAt: iso(0, 9) }),
  referral({ referralId: 'REF-EX-0005', patientName: 'Musa Ibrahim', patientPhone: '+2348030000015', patientGender: 'Male', patientDob: '1990-05-09', clinicalNote: 'Twisting injury, swelling, query fracture.', scanType: 'X-Ray', bodyPart: 'Knee', facilityName: 'Marina Scan Centre', facilityPrice: 18000, slot: { date: ymd(0), time: '2:00 PM', display: 'Today at 2:00 pm' }, status: 'Confirmed', paymentStatus: 'Pending', createdAt: iso(-5) }),
  referral({ referralId: 'REF-EX-0006', patientName: 'Femi Lawal', patientPhone: '+2348030000016', patientGender: 'Male', patientDob: '1975-09-18', clinicalNote: 'Right upper quadrant pain, deranged liver tests.', scanType: 'CT Scan (Computed Tomography)', bodyPart: 'Abdomen', facilityName: 'Harbour Point Diagnostics', facilityPrice: 120000, status: 'Report Ready', paymentStatus: 'Paid', createdAt: iso(-8) }),
  referral({ referralId: 'REF-EX-0007', patientName: 'Kemi Adebayo', patientEmail: 'kemi.adebayo@example.com', patientGender: 'Female', patientDob: '1971-12-05', clinicalNote: 'Routine screening, family history of breast cancer.', scanType: 'Mammography', bodyPart: 'Breast', facilityName: 'Harbour Point Diagnostics', facilityPrice: 45000, slot: { date: ymd(3), time: '11:00 AM', display: 'Fri at 11:00 am' }, status: 'Confirmed', paymentStatus: 'Pending', createdAt: iso(-1) }),
  referral({ referralId: 'REF-EX-0008', patientName: 'Ifeoma Nnaji', patientPhone: '+2348030000018', patientGender: 'Female', patientDob: '1995-02-11', clinicalNote: 'Epigastric pain, query gallstones.', scanType: 'Ultrasound (US)', bodyPart: 'Abdomen', facilityName: 'Northgate Imaging', facilityPrice: 25000, slot: { date: ymd(1), time: '8:30 AM', display: 'Wed at 8:30 am' }, status: 'Confirmed', paymentStatus: 'Paid', createdAt: iso(-4) }),
  referral({ referralId: 'REF-EX-0009', patientName: 'Amaka Obi', patientEmail: 'amaka.obi@example.com', patientGender: 'Female', patientDob: '1986-03-14', scanType: 'X-Ray', bodyPart: 'Lumbar Spine', facilityName: 'Marina Scan Centre', facilityPrice: 15000, status: 'Report Ready', paymentStatus: 'Paid', createdAt: iso(-40), clinicalNote: 'Initial assessment of back pain.' }),
  // A request centre that has not answered yet: the patient cannot pay until it accepts.
  referral({ referralId: 'REF-EX-0010', patientName: 'Zainab Yusuf', patientPhone: '+2348030000020', patientEmail: 'zainab.yusuf@example.com', patientGender: 'Female', patientDob: '1984-06-12', clinicalNote: 'Right knee pain and locking after a fall, query meniscal tear.', scanType: 'MRI Scan (Magnetic Resonance Imaging)', bodyPart: 'Knee', bodyParts: ['Knee'], facilityName: 'Marina Scan Centre', facilityPrice: 171000, slot: { date: ymd(2), time: '11:00 AM', display: `${new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', weekday: 'short' }).format(new Date(Date.now() + 2 * 864e5))} at 11:00 am` }, status: 'Booking in Progress', paymentStatus: 'Pending', centreRequest: { confirmBy: new Date(Date.now() + 21 * 36e5).toISOString(), acceptedAt: null }, createdAt: new Date(Date.now() - 3 * 36e5).toISOString() }),
  // A request centre that never answered: the time was released.
  referral({ referralId: 'REF-EX-0011', patientName: 'Chinedu Eze', patientPhone: '+2348030000021', patientGender: 'Male', patientDob: '1970-02-03', clinicalNote: 'Haematuria, query renal stones.', scanType: 'CT Scan (Computed Tomography)', bodyPart: 'Abdomen, Pelvis', bodyParts: ['Abdomen', 'Pelvis'], facilityName: 'Gbagada Imaging Centre', facilityPrice: 117000, slot: { date: ymd(1), time: '10:00 AM', display: 'Tomorrow at 10:00 am' }, status: 'Booking in Progress', paymentStatus: 'Pending', centreRequest: { confirmBy: new Date(Date.now() - 2 * 36e5).toISOString(), acceptedAt: null }, bookingEvents: [{ type: 'expired', at: new Date(Date.now() - 2 * 36e5).toISOString() }], createdAt: new Date(Date.now() - 26 * 36e5).toISOString() }),
];

export const mockAppointments: ClinicianAppointment[] = mockReferrals
  .filter((r) => r.slot.date)
  .map((r) => ({
    id: `APT-${r.referralId}`,
    referralId: r.referralId,
    patientName: r.patientName,
    scanType: r.scanType,
    bodyPart: r.bodyPart,
    facilityName: r.facilityName,
    slot: r.slot,
    date: r.slot.date,
    start_time: r.slot.time,
    status: r.status,
    paymentStatus: r.paymentStatus,
    createdAt: r.createdAt,
    source: 'referral_db' as const,
  }));

/** A token that looks like the server's: header.payload.signature, payload with exp. Signature is fake. */
export function mockToken(expiresInSeconds = 7 * 86_400): string {
  const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  const iat = Math.floor(Date.now() / 1000);
  return [
    b64({ alg: 'HS256', typ: 'JWT' }),
    b64({ userId: mockDoctor.id, id: mockDoctor.id, email: mockDoctor.email, role: 'clinician', user_type: 'Clinician', iat, exp: iat + expiresInSeconds }),
    'mock-signature',
  ].join('.');
}

/* ---------- Phase 4: centres (invented, Lagos) ---------- */

const WEEK: WorkingDay['day'][] = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const hours = (sat: string | null, sun: string | null = null, wk = ['08:00', '18:00']): WorkingDay[] =>
  WEEK.map((day) => {
    if (day === 'Saturday') return { day, isAvailable: Boolean(sat), startTime: sat ? '09:00' : '', endTime: sat ?? '' };
    if (day === 'Sunday') return { day, isAvailable: Boolean(sun), startTime: sun ? '10:00' : '', endTime: sun ?? '' };
    return { day, isAvailable: true, startTime: wk[0]!, endTime: wk[1]! };
  });

// Base prices in naira by scan, then each centre's own factor.
const BASE: Record<string, { price: number; minutes: number; tat: number }> = {
  'CT Scan (Computed Tomography)': { price: 85_000, minutes: 30, tat: 24 },
  'MRI Scan (Magnetic Resonance Imaging)': { price: 180_000, minutes: 45, tat: 48 },
  'Ultrasound (US)': { price: 20_000, minutes: 30, tat: 4 },
  'X-Ray': { price: 15_000, minutes: 15, tat: 4 },
  Mammography: { price: 40_000, minutes: 30, tat: 24 },
  Fluoroscopy: { price: 60_000, minutes: 45, tat: 24 },
  'Nuclear Medicine': { price: 250_000, minutes: 60, tat: 72 },
  'PET/CT Scan': { price: 650_000, minutes: 90, tat: 72 },
};
const round = (n: number) => Math.round(n / 500) * 500;

/** `only`: for these scan types the centre lists named body parts instead of one general service (so some visits do not fit). */
function services(id: string, factor: number, offers: string[], only: Record<string, string[]> = {}): CentreService[] {
  const out: CentreService[] = [];
  for (const scanType of offers) {
    const b = BASE[scanType]!;
    const named = only[scanType];
    if (named) {
      for (const part of named) {
        const combined = part.includes(' and ');
        out.push({ serviceId: `${id}-${scanType.slice(0, 3).toLowerCase()}-${part.toLowerCase().replace(/\W+/g, '-')}`, name: `${scanType.replace(/\s*\(.*\)/, '')} ${part}`, scanType, bodyPart: part, contrast: null, price: round(b.price * factor * (combined ? 1.6 : 1)), duration: b.minutes + (combined ? 15 : 0), turnaroundHours: b.tat });
      }
      continue;
    }
    // One general service per scan; CT and MRI also priced with contrast.
    out.push({ serviceId: `${id}-${scanType.slice(0, 3).toLowerCase()}`, name: scanType.replace(/\s*\(.*\)/, ''), scanType, bodyPart: null, contrast: null, price: round(b.price * factor), duration: b.minutes, turnaroundHours: Math.round(b.tat * (factor > 1.1 ? 0.5 : 1)) });
    if (/^(CT|MRI)/.test(scanType)) {
      out.push({ serviceId: `${id}-${scanType.slice(0, 3).toLowerCase()}-c`, name: `${scanType.replace(/\s*\(.*\)/, '')} with contrast`, scanType, bodyPart: null, contrast: 'With Contrast', price: round(b.price * factor * 1.35), duration: b.minutes + 15, turnaroundHours: Math.round(b.tat * (factor > 1.1 ? 0.5 : 1)), preparation: 'No food for 4 hours before. Bring a recent kidney function result if you have one.' });
    }
  }
  return out;
}

const ALL = Object.keys(BASE);
const CT = 'CT Scan (Computed Tomography)', MRI = 'MRI Scan (Magnetic Resonance Imaging)', US = 'Ultrasound (US)', XR = 'X-Ray', MG = 'Mammography';
type Seed = [id: string, name: string, street: string, area: string, rating: [number, number] | null, close: string | null, factor: number, offers: string[], instant: boolean, extra?: Partial<CentreOption> & { only?: Record<string, string[]> }];
const SEEDS: Seed[] = [
  ['northgate', 'Northgate Imaging', '12 Example Road', 'Ikeja', [4.6, 128], '14:00', 1.0, ALL.filter((x) => x !== 'PET/CT Scan'), true],
  ['harbour', 'Harbour Point Diagnostics', '3 Example Close', 'Victoria Island', [4.8, 342], '16:00', 1.25, ALL, true, { only: { [CT]: ['Brain', 'Chest', 'Abdomen and Pelvis', 'Abdomen', 'Pelvis', 'Cervical Spine', 'Lumbar Spine', 'Face and Sinuses', 'Neck', 'Knee', 'Hip'] } }],
  ['marina', 'Marina Scan Centre', '40 Example Street', 'Lagos Island', [4.4, 96], '14:00', 0.95, ALL.filter((x) => !['Nuclear Medicine', 'PET/CT Scan'].includes(x)), false],
  ['lekki', 'Lekki Radiology Clinic', '7 Example Avenue', 'Lekki', [4.7, 210], '15:00', 1.15, [CT, MRI, US, XR, MG], true],
  ['surulere', 'Surulere Diagnostic Hub', '22 Example Lane', 'Surulere', [4.2, 58], null, 0.8, [CT, US, XR], false, { only: { [CT]: ['Brain', 'Chest', 'Abdomen'] } }],
  ['yaba', 'Yaba Medical Imaging', '9 Example Crescent', 'Yaba', null, '13:00', 0.85, [US, XR, MG, 'Fluoroscopy'], false, { minAge: 16 }],
  ['ikoyi', 'Ikoyi Scan and Wellness', '18 Example Drive', 'Ikoyi', [4.9, 77], '15:00', 1.4, [CT, MRI, US, XR, MG], true],
  ['gbagada', 'Gbagada Imaging Centre', '5 Example Way', 'Gbagada', [4.3, 41], '14:00', 0.9, [CT, US, XR], false, { confirmWithinHours: 12 }],
  ['ajah', 'Ajah Diagnostics', '31 Example Road', 'Ajah', [4.1, 23], '13:00', 0.82, [US, XR, CT], true, { only: { [CT]: ['Brain', 'Chest'] } }],
  ['maryland', 'Maryland Radiology', '2 Example Street', 'Maryland', [4.5, 150], '16:00', 1.05, [CT, MRI, US, XR], true],
  ['festac', 'Festac Medical Imaging', '14 Example Avenue', 'Festac', [4.0, 19], '14:00', 0.78, [US, XR], false, { confirmWithinHours: 48 }],
  ['ogba', 'Ogba Scan Point', '6 Example Close', 'Ogba', null, '15:00', 0.88, [CT, US, XR, MG], false],
  ['magodo', 'Magodo Imaging and Heart', '11 Example Lane', 'Magodo', [4.6, 64], '14:00', 1.1, [CT, MRI, US, XR], true, { minAge: 12 }],
  ['ikorodu', 'Ikorodu Diagnostic Centre', '27 Example Road', 'Ikorodu', [3.9, 12], null, 0.75, [CT, US, XR], false, { only: { [CT]: ['Brain', 'Abdomen', 'Pelvis', 'Chest'] } }],
];
export const mockCentres: CentreOption[] = SEEDS.map(([id, name, street, area, rating, close, factor, offers, instant, extra = {}], i) => {
  const { only, ...rest } = extra;
  const providerId = `prov-${id}`;
  return {
    providerId, name, address: { street, city: area, state: 'Lagos' }, area, phone: `+23480300010${String(i + 1).padStart(2, '0')}`,
    rating: rating ? { average: rating[0], count: rating[1] } : null,
    workingHours: id === 'harbour' ? hours('16:00', '14:00', ['07:00', '20:00']) : hours(close),
    services: services(providerId, factor, offers, only),
    instantBooking: instant, confirmWithinHours: instant ? null : 24, minAge: null,
    ...rest,
  };
});
