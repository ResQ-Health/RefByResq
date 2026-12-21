import mongoose from 'mongoose';
import { Referral } from '../models/Referral.js';
import { getCoreApiBaseUrl } from '../config/security.js';

const CACHE_TTL_MS = 5 * 60 * 1000;
let providersCache = { at: 0, list: [] };
const servicesCache = new Map(); // providerId -> { at, list }
let coreApiDownUntil = 0;

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ORDERED_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const DEFAULT_HOURS = [
  { day: 'Monday', isAvailable: true, startTime: '08:00', endTime: '17:00' },
  { day: 'Tuesday', isAvailable: true, startTime: '08:00', endTime: '17:00' },
  { day: 'Wednesday', isAvailable: true, startTime: '08:00', endTime: '17:00' },
  { day: 'Thursday', isAvailable: true, startTime: '08:00', endTime: '17:00' },
  { day: 'Friday', isAvailable: true, startTime: '08:00', endTime: '17:00' },
  { day: 'Saturday', isAvailable: true, startTime: '09:00', endTime: '14:00' },
  { day: 'Sunday', isAvailable: false, startTime: '09:00', endTime: '13:00' },
];

const CATALOG_MODALITY_MAP = [
  { match: /\bpet\b/i, name: 'PET/CT Scan' },
  { match: /\bmri\b|magnetic resonance/i, name: 'MRI Scan (Magnetic Resonance Imaging)' },
  { match: /\bct\b|computed tomography/i, name: 'CT Scan (Computed Tomography)' },
  { match: /ultrasound|sonograph|doppler|echo/i, name: 'Ultrasound (Sonography)' },
  { match: /mammo/i, name: 'Mammography' },
  { match: /fluoro/i, name: 'Fluoroscopy' },
  { match: /nuclear|spect|scintigraph/i, name: 'Nuclear Medicine' },
  { match: /x-?ray|radiograph/i, name: 'X-Ray (Radiography)' },
];

const mapScanType = (svc) => {
  const raw = `${svc.modality || ''} ${svc.service_type || ''} ${svc.name || ''}`;
  for (const row of CATALOG_MODALITY_MAP) {
    if (row.match.test(raw)) return row.name;
  }
  return svc.modality || svc.service_type || 'X-Ray (Radiography)';
};

const mapContrast = (svc) => {
  const c = String(svc.procedure_details?.contrast || svc.contrast || '').toLowerCase();
  if (c.includes('with ') && !c.includes('without')) return 'With Contrast';
  if (c.includes('without')) return 'Without Contrast';
  if (/\bwith contrast\b/i.test(svc.name || '')) return 'With Contrast';
  if (/\bwithout contrast\b/i.test(svc.name || '')) return 'Without Contrast';
  return null;
};

const normalizeWorkingHours = (raw) => {
  if (!Array.isArray(raw) || raw.length === 0) return DEFAULT_HOURS;
  const byDay = new Map();
  for (const item of raw) {
    const day = ORDERED_DAYS.find((d) => d.toLowerCase() === String(item.day || '').toLowerCase());
    if (!day) continue;
    byDay.set(day, {
      day,
      isAvailable: item.isAvailable ?? item.is_available ?? true,
      startTime: String(item.startTime || item.start_time || '08:00').slice(0, 5),
      endTime: String(item.endTime || item.end_time || '17:00').slice(0, 5),
    });
  }
  if (byDay.size === 0) return DEFAULT_HOURS;
  return ORDERED_DAYS.map(
    (d) => byDay.get(d) || { day: d, isAvailable: false, startTime: '09:00', endTime: '17:00' }
  );
};

const mapService = (s) => {
  const turnaround =
    s.report_turnaround?.max ??
    s.report_turnaround?.min ??
    s.turnaround_hours ??
    s.turnaroundHours ??
    null;
  return {
    serviceId: String(s.id || s._id),
    name: String(s.name || 'Diagnostic Scan'),
    scanType: mapScanType(s),
    bodyPart: s.body_part || s.bodyPart || null,
    contrast: mapContrast(s),
    price: Number(s.price) || 0,
    duration: Number(s.duration) || 30,
    turnaroundHours: turnaround !== null ? Number(turnaround) : null,
    preparation: s.preparation || undefined,
    category: s.category || undefined,
    description: s.description || undefined,
    uses: s.uses || undefined,
  };
};

const mapProvider = (p, services) => {
  const addr = p.address || {};
  const area = addr.city || addr.lga || addr.state || 'Lagos';
  const instantBooking = Boolean(p.auto_confirm_appointments ?? p.instantBooking ?? false);
  const ratingAvg = Number(p.ratings?.average ?? p.rating?.average ?? 0);
  const ratingCount = Number(p.ratings?.count ?? p.rating?.count ?? 0);
  return {
    providerId: String(p.id || p._id),
    name: String(p.provider_name || p.name || 'Diagnostic Centre'),
    address: {
      street: addr.street || '',
      city: addr.city || '',
      state: addr.state || '',
    },
    area,
    phone: p.work_phone || p.phone || undefined,
    rating: ratingCount > 0 ? { average: ratingAvg, count: ratingCount } : null,
    workingHours: normalizeWorkingHours(p.working_hours || p.workingHours),
    services,
    image: p.banner_image_url || p.logo || null,
    instantBooking,
    confirmWithinHours: instantBooking ? null : Number(p.confirm_within_hours || 24),
    minAge: p.min_age != null ? Number(p.min_age) : null,
    _raw: p,
  };
};

/* ─────────── Lagos time & slot math (mirrors src/book/model.ts) ─────────── */

export const lagosYmd = (d = new Date()) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);

const lagosMinutes = (d = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return h * 60 + m;
};

const addDays = (ymd, n) => {
  const d = new Date(`${ymd}T12:00:00+01:00`);
  d.setUTCDate(d.getUTCDate() + n);
  return lagosYmd(d);
};

const weekday = (ymd) => DAYS[new Date(`${ymd}T12:00:00+01:00`).getUTCDay()];

const toMinutes = (t) => {
  const m = /^(\d{1,2}):(\d{2})\s*([AP]M)?$/i.exec(String(t || '').trim());
  if (!m) return Number.NaN;
  let h = Number(m[1]);
  const min = Number(m[2]);
  const mer = (m[3] || '').toUpperCase();
  if (h > 23 || min > 59) return Number.NaN;
  if (mer === 'PM' && h < 12) h += 12;
  if (mer === 'AM' && h === 12) h = 0;
  return h * 60 + min;
};

const fmtTime = (min) => {
  const h = Math.floor(min / 60);
  const m = min % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

const slotsFromHours = (hours, duration, from, days, now = new Date(), leadMin = 90, step = 30) => {
  const today = lagosYmd(now);
  const nowMin = lagosMinutes(now);
  const out = [];
  const len = Math.max(15, duration || 30);
  for (let i = 0; i < days; i++) {
    const date = addDays(from, i);
    if (date < today) continue;
    const wh = hours.find((h) => h.day === weekday(date));
    const times = [];
    if (wh?.isAvailable) {
      const start = toMinutes(wh.startTime);
      const end = toMinutes(wh.endTime);
      if (Number.isFinite(start) && Number.isFinite(end)) {
        for (let m = start; m + len <= end; m += step) {
          if (date === today && m < nowMin + leadMin) continue;
          times.push(fmtTime(m));
        }
      }
    }
    out.push({ date, times });
  }
  return out;
};

/* ─────────── Core API fetching with shared-DB fallback ─────────── */

const fetchJson = async (url, timeoutMs = 3000) => {
  if (Date.now() < coreApiDownUntil) {
    throw new Error('Core API cooldown');
  }
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    coreApiDownUntil = Date.now() + 30 * 1000;
    throw err;
  }
};

export const fetchCoreProviders = async () => {
  if (Date.now() - providersCache.at < CACHE_TTL_MS && providersCache.list.length > 0) {
    return providersCache.list;
  }

  const base = getCoreApiBaseUrl();
  try {
    const r = await fetchJson(`${base}/api/v1/providers/all?limit=100`);
    const list = r.data?.data || r.data?.providers || [];
    if (r.ok && Array.isArray(list) && list.length > 0) {
      providersCache = { at: Date.now(), list };
      return list;
    }
  } catch (err) {
    if (err.message !== 'Core API cooldown') {
      console.warn('Core providers fetch warning:', err.message);
    }
  }

  // Shared MongoDB fallback if providers collection lives in same cluster
  if (mongoose.connection.readyState === 1) {
    try {
      const docs = await mongoose.connection.db.collection('providers').find({}).limit(100).toArray();
      if (docs.length > 0) {
        providersCache = { at: Date.now(), list: docs };
        return docs;
      }
    } catch (_) {}
  }

  return providersCache.list;
};

export const fetchCoreServices = async (providerId) => {
  const key = String(providerId);
  const cached = servicesCache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return cached.list;
  }

  const base = getCoreApiBaseUrl();
  try {
    const r = await fetchJson(`${base}/api/v1/services/provider/${encodeURIComponent(key)}`);
    const list = r.data?.data || r.data?.services || [];
    if (r.ok && Array.isArray(list)) {
      const mapped = list.map(mapService);
      servicesCache.set(key, { at: Date.now(), list: mapped });
      return mapped;
    }
  } catch (err) {
    if (err.message !== 'Core API cooldown') {
      console.warn(`Core services fetch warning (${key}):`, err.message);
    }
  }

  if (mongoose.connection.readyState === 1) {
    try {
      const docs = await mongoose.connection.db
        .collection('services')
        .find({ $or: [{ provider_id: key }, { providerId: key }] })
        .toArray();
      if (docs.length > 0) {
        const mapped = docs.map(mapService);
        servicesCache.set(key, { at: Date.now(), list: mapped });
        return mapped;
      }
    } catch (_) {}
  }

  return cached?.list || [];
};

export const fetchBookedSlotsSet = async (providerId, from, to) => {
  const booked = new Set();
  if (mongoose.connection.readyState !== 1) return booked;

  const refs = await Referral.find({
    providerId: String(providerId),
    status: { $nin: ['Cancelled', 'Expired'] },
    'slot.date': { $gte: from, $lte: to },
  })
    .select('slot')
    .lean()
    .catch(() => []);

  for (const r of refs) {
    if (r.slot?.date && r.slot?.time) {
      booked.add(`${r.slot.date}|${r.slot.time.toUpperCase()}`);
    }
  }

  try {
    const appts = await mongoose.connection.db
      .collection('appointments')
      .find({
        provider_id: String(providerId),
        status: { $nin: ['cancelled', 'Cancelled', 'declined'] },
        date: { $gte: from, $lte: to },
      })
      .project({ date: 1, start_time: 1 })
      .toArray();
    for (const a of appts) {
      if (a.date && a.start_time) {
        booked.add(`${String(a.date).slice(0, 10)}|${String(a.start_time).toUpperCase()}`);
      }
    }
  } catch (_) {}

  return booked;
};

export const getFreeDaysForCentre = async (providerId, serviceIds = [], from = lagosYmd(), days = 14) => {
  const providers = await fetchCoreProviders();
  const rawProvider = providers.find((p) => String(p.id || p._id) === String(providerId));
  if (!rawProvider) return null;

  const services = await fetchCoreServices(providerId);
  const chosen = serviceIds
    .map((id) => services.find((s) => s.serviceId === String(id)))
    .filter(Boolean);
  const totalDuration = chosen.length
    ? chosen.reduce((n, s) => n + (Number(s.duration) || 30), 0)
    : 30;

  const hours = normalizeWorkingHours(rawProvider.working_hours || rawProvider.workingHours);
  const clampedDays = Math.min(21, Math.max(1, Number(days) || 14));
  const endDate = addDays(from, clampedDays);
  const booked = await fetchBookedSlotsSet(providerId, from, endDate);

  // Try core availability endpoint first if single service
  const base = getCoreApiBaseUrl();
  let coreDays = null;
  if (serviceIds.length <= 1) {
    try {
      const qs = serviceIds[0] ? `?service=${encodeURIComponent(serviceIds[0])}` : '';
      const r = await fetchJson(
        `${base}/api/v1/providers/${encodeURIComponent(providerId)}/availability${qs}`,
        3500
      );
      if (r.ok && Array.isArray(r.data?.data) && r.data.data.length > 0) {
        coreDays = r.data.data;
      }
    } catch (_) {}
  }

  const generated = slotsFromHours(hours, totalDuration, from, clampedDays);
  const coreByDate = new Map(
    (coreDays || []).map((d) => [String(d.date).slice(0, 10), Array.isArray(d.times) ? d.times : []])
  );

  return generated.map((d) => {
    const rawTimes = coreByDate.has(d.date) ? coreByDate.get(d.date) : d.times;
    return {
      date: d.date,
      times: rawTimes.filter((t) => !booked.has(`${d.date}|${String(t).toUpperCase()}`)),
    };
  });
};

export const getMappedCentreOption = async (providerId) => {
  const providers = await fetchCoreProviders();
  const raw = providers.find((p) => String(p.id || p._id) === String(providerId));
  if (!raw) return null;
  const services = await fetchCoreServices(providerId);
  return mapProvider(raw, services);
};

/* ─────────── Visit matching (mirrors src/book/model.ts) ─────────── */

const sameStr = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();

const matchService = (services, scanType, bodyPart, contrastOption) => {
  const candidates = services.filter((s) => sameStr(s.scanType, scanType));
  const score = (s) =>
    (sameStr(s.bodyPart, bodyPart) ? 4 : s.bodyPart ? -10 : 0) +
    (contrastOption && contrastOption !== 'Not Specified'
      ? sameStr(s.contrast, contrastOption)
        ? 2
        : s.contrast
          ? -3
          : 0
      : 0);
  const best = candidates
    .map((s) => ({ s, v: score(s) }))
    .filter((x) => x.v >= 0)
    .sort((a, b) => b.v - a.v || a.s.price - b.s.price)[0];
  return best?.s || null;
};

const matchVisit = (centre, ask) => {
  const parts = ask.bodyParts.filter(Boolean);
  if (!parts.length) return null;
  const norm = (x) => String(x || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (parts.length > 1) {
    const combined = centre.services.find(
      (s) =>
        sameStr(s.scanType, ask.scanType) &&
        s.bodyPart &&
        parts.every((p) => norm(s.bodyPart).split(/\s*(?:&|and|,)\s*/).includes(norm(p))) &&
        (!ask.contrastOption ||
          ask.contrastOption === 'Not Specified' ||
          !s.contrast ||
          s.contrast === ask.contrastOption)
    );
    if (combined) {
      return {
        lines: [{ bodyPart: combined.bodyPart, service: combined }],
        total: combined.price,
        duration: combined.duration,
      };
    }
  }
  const lines = [];
  for (const p of parts) {
    const svc = matchService(centre.services, ask.scanType, p, ask.contrastOption);
    if (!svc) return null;
    lines.push({ bodyPart: p, service: svc });
  }
  return {
    lines,
    total: lines.reduce((n, l) => n + l.service.price, 0),
    duration: lines.reduce((n, l) => n + l.service.duration, 0),
  };
};

/* ─────────── Route handlers ─────────── */

export const listCentres = async (req, res) => {
  try {
    const scanType = String(req.query.scanType || '').trim();
    const partsRaw = String(req.query.bodyParts || req.query.bodyPart || '');
    const bodyParts = partsRaw
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
    if (!scanType || !bodyParts.length) {
      return res.status(400).json({
        success: false,
        message: 'scanType and bodyParts are required',
      });
    }

    const contrastOption = String(req.query.contrast || '').trim();
    const q = String(req.query.q || '').toLowerCase().trim();
    const instantOnly = req.query.instant === '1';
    const sort = String(req.query.sort || 'recommended');
    const limit = Math.min(50, Math.max(1, Number(req.query.limit || 10) || 10));
    const page = Math.max(1, Number(req.query.page || 1) || 1);

    const rawProviders = await fetchCoreProviders();
    if (!rawProviders.length) {
      return res.status(200).json({
        success: true,
        centres: [],
        total: 0,
        page,
        hasMore: false,
      });
    }

    const ask = { scanType, bodyParts, contrastOption };
    const mapped = await Promise.all(
      rawProviders.map(async (p) => {
        const pid = String(p.id || p._id);
        const svcs = await fetchCoreServices(pid);
        return mapProvider(p, svcs);
      })
    );

    const today = lagosYmd();
    const rows = [];
    for (const c of mapped) {
      if (instantOnly && !c.instantBooking) continue;
      if (q && !c.name.toLowerCase().includes(q) && !c.area.toLowerCase().includes(q)) continue;
      const m = matchVisit(c, ask);
      if (!m) continue;
      const used = [...new Map(m.lines.map((l) => [l.service.serviceId, l.service])).values()];
      const days = await getFreeDaysForCentre(
        c.providerId,
        used.map((u) => u.serviceId),
        today,
        14
      );
      const firstDay = days?.find((d) => d.times.length > 0);
      const { _raw, ...cleanCentre } = c;
      rows.push({
        ...cleanCentre,
        services: used,
        nextSlot: firstDay ? { date: firstDay.date, time: firstDay.times[0] } : null,
        _total: m.total,
      });
    }

    const timeKey = (t) => {
      const m = toMinutes(t);
      return Number.isFinite(m) ? String(m).padStart(4, '0') : '9999';
    };
    const soon = (c) => (c.nextSlot ? `${c.nextSlot.date} ${timeKey(c.nextSlot.time)}` : '9999');

    const sorters = {
      price: (a, b) => a._total - b._total,
      'price-desc': (a, b) => b._total - a._total,
      rating: (a, b) => (b.rating?.average ?? 0) - (a.rating?.average ?? 0),
      soonest: (a, b) => soon(a).localeCompare(soon(b)),
      recommended: (a, b) =>
        Number(Boolean(b.instantBooking)) - Number(Boolean(a.instantBooking)) ||
        soon(a).localeCompare(soon(b)) ||
        a._total - b._total,
    };
    rows.sort(sorters[sort] || sorters.recommended);

    const shown = rows.slice((page - 1) * limit, page * limit).map(({ _total, ...c }) => c);
    return res.status(200).json({
      success: true,
      centres: shown,
      total: rows.length,
      page,
      hasMore: page * limit < rows.length,
    });
  } catch (error) {
    console.error('listCentres error:', error);
    return res.status(502).json({ success: false, message: 'Could not load diagnostic centres.' });
  }
};

export const getCentreSlots = async (req, res) => {
  try {
    const providerId = decodeURIComponent(String(req.params.providerId || ''));
    const from = String(req.query.from || lagosYmd());
    const days = Math.min(21, Math.max(1, Number(req.query.days || 14) || 14));
    const ids = String(req.query.serviceIds || req.query.serviceId || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const result = await getFreeDaysForCentre(providerId, ids, from, days);
    if (!result) {
      return res.status(404).json({ success: false, message: 'Centre not found' });
    }
    return res.status(200).json({ success: true, days: result });
  } catch (error) {
    console.error('getCentreSlots error:', error);
    return res.status(502).json({ success: false, message: 'Could not load free times.' });
  }
};

export const getCentreProfile = async (req, res) => {
  try {
    const providerId = decodeURIComponent(String(req.params.providerId || ''));
    const mapped = await getMappedCentreOption(providerId);
    if (!mapped) {
      return res.status(404).json({ success: false, message: 'Centre not found' });
    }

    const { _raw: raw, ...base } = mapped;
    const images = [
      ...(raw.banner_image_url ? [raw.banner_image_url] : []),
      ...(Array.isArray(raw.images) ? raw.images : []),
    ].filter(Boolean);

    const centre = {
      ...base,
      about: raw.about || raw.description || undefined,
      email: raw.email || raw.work_email || undefined,
      images,
      socialMedia: raw.social_media || raw.socialMedia || undefined,
      accreditations: Array.isArray(raw.accreditations) ? raw.accreditations : undefined,
      bookingPolicy: raw.booking_policy || raw.bookingPolicy || undefined,
      ratingBreakdown: raw.rating_breakdown || raw.ratingBreakdown || undefined,
      reviews: Array.isArray(raw.reviews) ? raw.reviews : undefined,
    };

    return res.status(200).json({ success: true, centre });
  } catch (error) {
    console.error('getCentreProfile error:', error);
    return res.status(502).json({ success: false, message: 'Could not load centre details.' });
  }
};
