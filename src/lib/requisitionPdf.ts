// The requisition as a real PDF file (A4), drawn as text so it stays sharp and small. Loaded only when the doctor
// taps Download. From ResQ's sample form it keeps: the patient and reference bar on every page, the safety screening
// as a ticked list, and an electronic signature with the doctor's name in capitals, the time it was signed and the
// licence number. It makes no claims the system cannot back (no certificates, hashes or board approvals).
import { scanOf } from '../refer/model';
import type { ReferralV3, SafetyQuestionId } from '../contract/contract';

export interface PdfDoctor { fullname?: string; specialty?: string; practiceName?: string; licence?: string; licenceVerified?: boolean; phone?: string; email?: string }
export interface PdfInput {
  r: ReferralV3;
  doctor: PdfDoctor;
  safetyText: Partial<Record<SafetyQuestionId, string>>;
  age: number | null;
  centre: string | null;
  appointment: string | null;
  /** The doctor's drawn signature (PNG or JPEG data URL). Without it the name in capitals signs the form. */
  signatureImage?: string | null;
}

const NAVY: [number, number, number] = [24, 25, 98];
const GREY: [number, number, number] = [92, 94, 128];
const LINE: [number, number, number] = [214, 216, 232];
const GREEN: [number, number, number] = [10, 122, 80];
const AMBER: [number, number, number] = [166, 90, 0];

const phone = (p: string) => { const d = p.replace(/[^\d+]/g, ''); const m = /^\+(234|233|27|44)(\d{3})(\d{3})(\d+)$/.exec(d); return m ? `+${m[1]} ${m[2]} ${m[3]} ${m[4]}` : p; };
const fmt = (iso: string, withTime = false) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'short', year: 'numeric', ...(withTime ? { hour: 'numeric', minute: '2-digit', hour12: true } : {}) }).format(d) + (withTime ? ' WAT' : '');
};

export async function downloadRequisitionPdf(input: PdfInput): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const { r, doctor } = input;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = 210, M = 16, CW = W - M * 2;
  let y = 0;
  const sigName = doctor.fullname ? `DR ${doctor.fullname.replace(/^dr\.?\s+/i, '').toUpperCase()}` : '';
  const signedAt = fmt(r.createdAt, true);

  const text = (t: string, x: number, size = 10, style: 'normal' | 'bold' | 'italic' | 'bolditalic' = 'normal', color = NAVY, font = 'helvetica') => {
    doc.setFont(font, style); doc.setFontSize(size); doc.setTextColor(...color); doc.text(t, x, y);
  };
  const wrap = (t: string, x: number, width: number, size = 10, style: 'normal' | 'bold' = 'normal', color = NAVY, lh = 4.8) => {
    doc.setFont('helvetica', style); doc.setFontSize(size); doc.setTextColor(...color);
    const lines = doc.splitTextToSize(t, width) as string[];
    lines.forEach((l) => { ensure(lh); doc.text(l, x, y); y += lh; });
  };
  const ensure = (h: number) => { if (y + h > 297 - 22) { doc.addPage(); header(); } };
  const rule = (color = LINE) => { doc.setDrawColor(...color); doc.setLineWidth(0.3); doc.line(M, y, W - M, y); };
  const section = (title: string) => {
    ensure(16); y += 4;
    text(title.toUpperCase(), M, 8.5, 'bold', GREY); y += 2.5; rule(); y += 5.5;
  };
  const kv = (pairs: [string, string][]) => {
    const colW = CW / 2;
    for (let i = 0; i < pairs.length; i += 2) {
      ensure(11);
      pairs.slice(i, i + 2).forEach(([k, v], j) => {
        const x = M + j * colW;
        const yy = y;
        if (!k) return;
        text(k, x, 7.5, 'normal', GREY); y = yy + 4.4;
        doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(...NAVY);
        doc.text((doc.splitTextToSize(v || '—', colW - 4) as string[])[0] ?? '—', x, y);
        y = yy;
      });
      y += 11;
    }
  };
  // Patient bar on every page, as on the sample
  const header = () => {
    y = 14;
    doc.setFillColor(...NAVY); doc.roundedRect(M, y - 5.5, 7, 7, 1.5, 1.5, 'F');
    text('ResQ Health', M + 9.5, 11, 'bold'); y += 4.5;
    text('Diagnostic requisition · RefByResQ', M + 9.5, 8, 'normal', GREY);
    y = 13.5; doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(...NAVY);
    doc.text(`Ref ${r.referralId}`, W - M, y, { align: 'right' }); y += 4.5;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...GREY);
    doc.text(fmt(r.createdAt), W - M, y, { align: 'right' });
    y = 24;
    doc.setDrawColor(...LINE); doc.setFillColor(246, 247, 252); doc.roundedRect(M, y, CW, 10, 2, 2, 'FD');
    y += 6.5; text(r.patientName, M + 4, 10.5, 'bold');
    const meta = [r.patientGender, input.age !== null ? `${input.age} years` : '', r.priority && r.priority !== 'Routine' ? r.priority.toUpperCase() : ''].filter(Boolean).join('  ·  ');
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...(r.priority && r.priority !== 'Routine' ? AMBER : GREY));
    doc.text(meta, W - M - 4, y, { align: 'right' });
    y = 40;
  };

  header();
  if (r.status === 'Cancelled') { text('CANCELLED', M, 12, 'bold', AMBER); y += 6; }

  section('Patient');
  kv([
    ['Name', r.patientName], ['Sex', r.patientGender || '—'],
    ['Age', input.age !== null ? `${input.age} years` : '—'], ['Phone', r.patientPhone ? phone(r.patientPhone) : '—'],
    ...(r.caregiver ? [[r.caregiver.relationship || 'Contact', `${r.caregiver.name}, ${phone(r.caregiver.phone)}`] as [string, string]] : []),
  ]);

  section('Examination requested');
  const sc = scanOf(r);
  const parts = sc.bodyParts.length ? sc.bodyParts : [r.bodyPart];
  parts.forEach((part) => {
    ensure(7);
    doc.setDrawColor(...GREEN); doc.setLineWidth(0.5); doc.line(M + 0.6, y - 1.4, M + 1.8, y); doc.line(M + 1.8, y, M + 4, y - 3);
    const extra = r.contrastOption && r.contrastOption !== 'Not Specified' ? r.contrastOption.toLowerCase() : '';
    text(`${r.scanType}: ${part}${extra ? ` (${extra})` : ''}`, M + 7, 11, 'bold'); y += 6.5;
  });
  y += 1;
  kv([['Priority', r.priority || 'Routine'], ['Centre', input.centre || 'Patient to choose']]);
  if (input.appointment) kv([['Appointment', input.appointment], ['', '']]);
  text('Clinical information', M, 7.5, 'normal', GREY); y += 4.6;
  wrap(r.clinicalNote || '—', M, CW, 10);
  if (r.clinicalQuestion) { y += 1.5; text('Question for the radiologist', M, 7.5, 'normal', GREY); y += 4.6; wrap(r.clinicalQuestion, M, CW, 10); }

  const answered = Object.entries(r.safety ?? {}).filter(([, v]) => v) as [SafetyQuestionId, string][];
  if (answered.length) {
    section('Pre-examination safety screening');
    const colW = CW / 2;
    for (let i = 0; i < answered.length; i += 2) {
      const pair = answered.slice(i, i + 2);
      const rows = pair.map(([k, v]) => doc.splitTextToSize(`${(input.safetyText[k] ?? k).replace(/\?$/, '')}: ${v === 'yes' ? 'Yes' : v === 'unsure' ? 'Not sure' : 'No'}`, colW - 10) as string[]);
      const h = Math.max(...rows.map((l) => l.length)) * 4.2 + 2.6;
      ensure(h);
      pair.forEach(([, v], j) => {
        const x = M + j * colW;
        const ok = v === 'no';
        // A small box with a tick (clear) or an exclamation mark (flagged)
        doc.setDrawColor(...(ok ? GREEN : AMBER)); doc.setLineWidth(0.35); doc.roundedRect(x, y - 3.4, 4.2, 4.2, 0.8, 0.8, 'S');
        if (ok) { doc.setLineWidth(0.5); doc.line(x + 0.9, y - 1.4, x + 1.8, y - 0.4); doc.line(x + 1.8, y - 0.4, x + 3.4, y - 2.6); }
        else { doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(...AMBER); doc.text('!', x + 1.6, y - 0.4); }
        doc.setFont('helvetica', ok ? 'normal' : 'bold'); doc.setFontSize(9); doc.setTextColor(...(ok ? NAVY : AMBER));
        rows[j]!.forEach((l, li) => doc.text(l, x + 6.5, y + li * 4.2));
      });
      y += h;
    }
    if (r.safetyNote) { y += 1; wrap(r.safetyNote, M, CW, 9, 'normal', GREY); }
  }

  section('Referring doctor');
  kv([
    ['Name', doctor.fullname ? `Dr ${doctor.fullname.replace(/^dr\.?\s+/i, '')}` : '—'], ['Specialty', doctor.specialty || '—'],
    ['Practice', doctor.practiceName || '—'], ['Licence no.', doctor.licence ? `${doctor.licence}${doctor.licenceVerified ? ' (verified by ResQ)' : ''}` : 'Not provided'],
    ['Phone', doctor.phone || '—'], ['Email', doctor.email || '—'],
  ]);

  // Electronic signature, as on the sample: the name in a script hand, then the facts behind it
  ensure(34); y += 2;
  doc.setDrawColor(...LINE); doc.setLineWidth(0.3); doc.setLineDashPattern([1.2, 1.2], 0); doc.line(M, y, W - M, y); doc.setLineDashPattern([], 0); y += 7;
  text('AUTHORISED CLINICIAN SIGNATURE', M, 7.5, 'bold', GREY); y += 9;
  let drawn = false;
  if (input.signatureImage) {
    try {
      const fmt = input.signatureImage.startsWith('data:image/jpeg') ? 'JPEG' : 'PNG';
      doc.addImage(input.signatureImage, fmt, M, y - 7, 48, 16);
      y += 11; drawn = true;
      if (sigName) text(sigName, M, 9, 'bold', NAVY);
    } catch { drawn = false; }
  }
  if (!drawn) { if (sigName) text(sigName, M, 19, 'bolditalic', NAVY, 'times'); else text('Not signed: no name on the profile', M, 10, 'normal', AMBER); }
  y += 6;
  text('Electronically signed', M, 9, 'bold', GREEN); y += 4.6;
  text(`${signedAt}${doctor.licence ? `  ·  Licence ${doctor.licence}` : ''}`, M, 8, 'normal', GREY);

  // Footer on every page
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    y = 297 - 14; rule();
    y += 5; doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...GREY);
    doc.text(`ResQ Health diagnostic requisition  ·  Ref ${r.referralId}  ·  Present at the centre with a photo ID`, M, y);
    doc.text(`Page ${i} of ${pages}`, W - M, y, { align: 'right' });
  }
  doc.setProperties({ title: `Requisition ${r.referralId}`, subject: 'Diagnostic requisition', author: sigName || 'RefByResQ', creator: 'RefByResQ' });
  doc.save(`Requisition ${r.referralId} ${r.patientName.replace(/[^\p{L}\p{N} ]/gu, '')}.pdf`);
}
