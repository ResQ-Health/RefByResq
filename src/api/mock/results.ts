// Preview data and rules for results and notifications (Phase 5). Every name is invented.
import type { Notice, NoticePrefs, ResultReport } from '../../contract/contract';

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

export const results: ResultReport[] = [
  {
    id: 'res_femi', referralId: 'REF-EX-0006', patientName: 'Femi Lawal', scanLabel: 'CT abdomen', facilityName: 'Harbour Point Diagnostics',
    radiologist: 'Dr T. Example (Radiologist)', status: 'final', receivedAt: ago(26 * 60), examDate: ago(28 * 60).slice(0, 10),
    impression: 'Thickened appendix with surrounding fat stranding, in keeping with acute appendicitis. No free air. No collection.',
    critical: true, criticalNote: 'Acute appendicitis. Centre called the patient and advised the emergency department.',
    readAt: ago(25 * 60), acknowledgedAt: ago(24 * 60), acknowledgeNote: 'Spoke to patient, referred to general surgery.',
  },
  {
    id: 'res_amaka_old', referralId: 'REF-EX-0009', patientName: 'Amaka Obi', scanLabel: 'X-ray lumbar spine', facilityName: 'Marina Scan Centre',
    radiologist: 'Dr K. Example (Radiologist)', status: 'final', receivedAt: ago(39 * 24 * 60), examDate: ago(40 * 24 * 60).slice(0, 10),
    impression: 'Mild degenerative change at L4/5 and L5/S1. No fracture. Alignment normal.',
    critical: false, readAt: ago(39 * 24 * 60), reviewedAt: ago(39 * 24 * 60), sharedAt: ago(38 * 24 * 60),
  },
  {
    id: 'res_femi_us', referralId: 'REF-EX-0006', patientName: 'Femi Lawal', scanLabel: 'Ultrasound abdomen', facilityName: 'Harbour Point Diagnostics',
    radiologist: 'Dr T. Example (Radiologist)', status: 'final', receivedAt: ago(90), examDate: ago(120).slice(0, 10),
    impression: 'Small amount of free fluid in the right iliac fossa. No abscess seen.',
    critical: false,
  },
];

export const notices: Notice[] = [
  { id: 'n1', kind: 'result_ready', at: ago(90), title: 'Result ready: Femi Lawal', body: 'Ultrasound abdomen, Harbour Point Diagnostics', path: '/results/res_femi_us', read: false },
  { id: 'n2', kind: 'paid', at: ago(5 * 60), title: 'Amaka Obi paid ₦185,000', body: 'MRI lumbar spine, today at 10:30 AM', path: '/referrals/REF-EX-0001', read: false },
  { id: 'n3', kind: 'booking_changed', at: ago(3 * 60), title: 'Harbour Point Diagnostics declined a booking', body: 'Kemi Adebayo, mammography', path: '/referrals/REF-EX-0007', read: false },
  { id: 'n7', kind: 'booking_changed', at: ago(120), title: 'Gbagada Imaging Centre did not answer', body: 'Chinedu Eze, CT abdomen and pelvis. The time was released; book another centre.', path: '/referrals/REF-EX-0011', read: false },
  { id: 'n4', kind: 'link_opened', at: ago(20 * 60), title: 'Ifeoma Nnaji opened the booking link', path: '/referrals/REF-EX-0008', read: true },
  { id: 'n5', kind: 'critical_result', at: ago(26 * 60), title: 'Urgent result: Femi Lawal', body: 'CT abdomen. Acknowledged.', path: '/results/res_femi', read: true },
  { id: 'n6', kind: 'booked', at: ago(30 * 60), title: 'Halima Bello booked Northgate Imaging', body: 'Tomorrow at 2:00 PM', path: '/referrals/REF-EX-0004', read: true },
];

const on = { push: true, sms: false, email: false };
export let prefs: NoticePrefs = {
  critical_result: { push: true, sms: true, email: true },
  result_ready: { ...on, email: true },
  paid: { ...on },
  booked: { ...on },
  booking_changed: { ...on, sms: true },
  link_opened: { push: false, sms: false, email: false },
  licence: { push: true, sms: false, email: true },
};
export function setPrefs(p: NoticePrefs) {
  // Critical results always reach the doctor by push and text message.
  prefs = { ...p, critical_result: { ...p.critical_result, push: true, sms: true } };
  return prefs;
}

/** Preview control: an urgent result arrives now. */
export function simulateCritical(): ResultReport {
  const r: ResultReport = {
    id: `res_urgent_${Date.now().toString(36)}`, referralId: 'REF-EX-0001', patientName: 'Amaka Obi', scanLabel: 'MRI lumbar spine', facilityName: 'Harbour Point Diagnostics',
    radiologist: 'Dr T. Example (Radiologist)', status: 'final', receivedAt: new Date().toISOString(), examDate: new Date().toISOString().slice(0, 10),
    impression: 'Large central disc extrusion at L4/5 compressing the cauda equina.',
    critical: true, criticalNote: 'Possible cauda equina compression. Needs same-day surgical review.',
  };
  results.unshift(r);
  notices.unshift({ id: `n_${r.id}`, kind: 'critical_result', at: r.receivedAt, title: 'Urgent result: Amaka Obi', body: 'MRI lumbar spine. Needs your review now.', path: `/results/${r.id}`, read: false });
  return r;
}

/** A small, valid one-page PDF standing in for the centre's report file. */
export function reportPdf(r: ResultReport): string {
  const esc = (t: string) => t.replace(/[\\()]/g, (c) => `\\${c}`);
  const lines = [
    `${r.facilityName}`, `Radiology report (example)`, ``, `Patient: ${r.patientName}`, `Examination: ${r.scanLabel}`, `Exam date: ${r.examDate ?? ''}`, ``,
    `Impression:`, ...wrap(r.impression, 80), ``, r.radiologist ?? '',
  ];
  const text = lines.map((l, i) => `BT /F1 11 Tf 56 ${780 - i * 16} Td (${esc(l)}) Tj ET`).join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offs: number[] = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return URL.createObjectURL(new Blob([out], { type: 'application/pdf' }));
}
function wrap(t: string, n: number): string[] {
  const words = t.split(' ');
  const out: string[] = [];
  let line = '';
  for (const w of words) { if ((line + ' ' + w).trim().length > n) { out.push(line); line = w; } else line = (line + ' ' + w).trim(); }
  if (line) out.push(line);
  return out;
}
