import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { Referral } from '../models/Referral.js';
import { Draft } from '../models/Draft.js';
import { User } from '../models/User.js';
import { getJwtSecret, getPatientPortalUrl } from '../config/security.js';
import { sendPatientReferralEmail, sendPlainNotificationEmail } from '../config/mailer.js';
import {
  syncReferralToPatientApp,
  confirmPatientAppBooking,
  bookClinicianAppointment,
  getClinicianAppointments,
} from '../services/patientSyncService.js';
import {
  fetchBookedSlotsSet,
  getFreeDaysForCentre,
  getMappedCentreOption,
  lagosYmd,
} from './centresController.js';
import { createNotice, recordCommissionForPaidReferral } from '../services/noticeService.js';

const OPEN_REFERRAL = 'Patient Choice (Open Referral)';

const normalizeReferralDoc = (r) => {
  const slotObj = r.slot && typeof r.slot === 'object' ? r.slot : {};
  return {
    ...r,
    referralId: String(r.referralId || r._id || ''),
    patientName: String(r.patientName || 'Patient'),
    patientEmail: String(r.patientEmail || ''),
    patientPhone: String(r.patientPhone || ''),
    patientGender: String(r.patientGender || ''),
    patientDob: String(r.patientDob || ''),
    patientAddress: String(r.patientAddress || ''),
    scanType: String(r.scanType || 'Diagnostic Scan'),
    bodyPart: String(r.bodyPart || ''),
    contrastOption: String(r.contrastOption || 'Not Specified'),
    clinicalNote: String(r.clinicalNote || ''),
    priority: String(r.priority || 'Routine'),
    facilityName: String(r.facilityName || OPEN_REFERRAL),
    facilityAddress: String(r.facilityAddress || ''),
    facilityPrice: Number(r.facilityPrice) || 0,
    slot: {
      date: String(slotObj.date || ''),
      time: String(slotObj.time || ''),
      display: String(slotObj.display || ''),
    },
    status: String(r.status || 'Submitted'),
    paymentStatus: String(r.paymentStatus || 'Pending'),
    ...(r.createdAt ? { createdAt: new Date(r.createdAt).toISOString() } : {}),
    ...(r.updatedAt ? { updatedAt: new Date(r.updatedAt).toISOString() } : {}),
  };
};

const toIsoDateYmd = (raw) => {
  if (!raw) return '';
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString().slice(0, 10);
  }
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : d.toISOString().slice(0, 10);
};

const generateReferralId = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Math.floor(10000 + Math.random() * 90000);
  return `REF-${y}${m}${d}-${rand}`;
};

const findReferralQuery = (id) => {
  const conditions = [{ referralId: id }, { referralToken: id }];
  if (/^[0-9a-fA-F]{24}$/.test(id)) {
    conditions.push({ _id: id });
  }
  return { $or: conditions };
};

const verifyPaystackReference = async (reference) => {
  const secret = (process.env.PAYSTACK_SECRET_KEY || '').trim();
  if (!secret || !reference) return { skipped: true };
  try {
    const res = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
      {
        headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(6000),
      }
    );
    const data = await res.json().catch(() => null);
    if (res.ok && data?.status === true && data?.data?.status === 'success') {
      return {
        verified: true,
        method: data.data.channel || 'Paystack',
        paidAt: data.data.paid_at ? new Date(data.data.paid_at) : new Date(),
      };
    }
    return { verified: false, message: data?.message || 'Payment verification failed.' };
  } catch (err) {
    return { error: err.message };
  }
};

/**
 * 1. Create Referral
 * POST /api/referrals
 */
export const createReferral = async (req, res) => {
  try {
    const {
      doctorEmail,
      doctorName,
      doctorSpecialty,
      doctorPractice,
      patientName,
      patientEmail,
      patientPhone,
      patientGender,
      patientDob,
      patientAddress,
      scanType,
      bodyPart,
      bodyParts,
      contrastOption,
      clinicalNote,
      clinicalQuestion,
      relevantHistory,
      safety,
      safetyNote,
      caregiver,
      attachments,
      linkChannels,
      draftId,
      priority,
      facilityId,
      providerId,
      serviceId,
      serviceIds,
      services,
      facilityName,
      facilityAddress,
      facilityPrice,
      slot,
      status,
      patientId,
      notes,
      formData,
    } = req.body;

    const resolvedParts =
      Array.isArray(bodyParts) && bodyParts.length > 0
        ? bodyParts.map((p) => String(p).trim()).filter(Boolean)
        : bodyPart
          ? [String(bodyPart).trim()]
          : [];
    const resolvedBodyPart = bodyPart || resolvedParts.join(', ');

    if (!patientName || !scanType || !resolvedBodyPart) {
      return res.status(400).json({
        success: false,
        message: 'Patient name, scan type, and body part are required',
      });
    }

    const effectiveDoctorEmail = (req.user?.email || doctorEmail || 'doctor@resqhealth.com')
      .toLowerCase()
      .trim();
    const effectivePatientEmail = (patientEmail || '').toLowerCase().trim();
    const effectivePatientPhone = String(patientPhone || '').trim();

    if (!effectivePatientEmail && !effectivePatientPhone) {
      return res.status(400).json({
        success: false,
        message: 'Provide a patient phone number or email address.',
      });
    }

    // Idempotency-Key deduplication (24 hours)
    const idempotencyKey = String(req.headers['idempotency-key'] || '').trim();
    if (idempotencyKey) {
      const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const existing = await Referral.findOne({
        doctorEmail: effectiveDoctorEmail,
        idempotencyKey,
        createdAt: { $gte: cutoff },
      }).lean();
      if (existing) {
        return res.status(200).json({
          success: true,
          message: 'Referral already created',
          referral: existing,
        });
      }
    }

    const isDirectBooking = Boolean(
      facilityName &&
        facilityName !== OPEN_REFERRAL &&
        slot?.date &&
        slot?.time
    );

    let centreOption = null;
    if (isDirectBooking && providerId) {
      const bookedSet = await fetchBookedSlotsSet(providerId, slot.date, slot.date);
      if (bookedSet.has(`${slot.date}|${String(slot.time).toUpperCase()}`)) {
        const usedIds = Array.isArray(serviceIds) && serviceIds.length ? serviceIds : serviceId ? [serviceId] : [];
        const days = (await getFreeDaysForCentre(providerId, usedIds, slot.date, 7)) || [];
        return res.status(409).json({
          success: false,
          error: 'slot_taken',
          message: 'That time was just taken.',
          days,
        });
      }
      centreOption = await getMappedCentreOption(providerId).catch(() => null);
    }

    const referralId = req.body.referralId || generateReferralId();
    const referralToken = crypto.randomBytes(16).toString('base64url');
    const patientPortalBase = getPatientPortalUrl();
    const referralLink = `${patientPortalBase}/?referralId=${referralId}`;

    const effectiveProviderId =
      providerId || (facilityId && !facilityId.startsWith('fac-') ? facilityId : 'CWZDBt9Xmv');
    const effectiveServiceId = serviceId || (Array.isArray(serviceIds) && serviceIds[0]) || 'P7S_Vf3fBt';

    const resolvedChannels =
      Array.isArray(linkChannels) && linkChannels.length > 0
        ? linkChannels
        : [
            ...(effectivePatientPhone ? ['sms'] : []),
            ...(effectivePatientEmail ? ['email'] : []),
          ];

    const now = new Date();
    const linkExpiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const instantBooking = centreOption ? Boolean(centreOption.instantBooking) : false;
    const centreRequest =
      isDirectBooking && !instantBooking
        ? {
            confirmBy: new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
            acceptedAt: null,
          }
        : null;

    const initialStatus =
      status ||
      (isDirectBooking
        ? instantBooking
          ? 'Confirmed'
          : 'Booking in Progress'
        : facilityName && facilityName !== OPEN_REFERRAL
          ? 'Booking in Progress'
          : 'Submitted');

    const newReferral = new Referral({
      referralId,
      referralToken,
      ...(idempotencyKey ? { idempotencyKey } : {}),
      doctorEmail: effectiveDoctorEmail,
      doctorName: doctorName || req.user?.fullname || 'Dr. Specialist',
      doctorSpecialty: doctorSpecialty || req.user?.specialty || 'Consultant Specialist',
      doctorPractice: doctorPractice || req.user?.practiceName || 'ResQ Medical Center',
      patientName: patientName.trim(),
      patientEmail: effectivePatientEmail,
      patientPhone: effectivePatientPhone,
      patientGender: patientGender || '',
      patientDob: patientDob || '',
      patientAddress: patientAddress || '',
      scanType,
      bodyPart: resolvedBodyPart,
      ...(resolvedParts.length > 0 ? { bodyParts: resolvedParts } : {}),
      contrastOption: contrastOption || 'Not Specified',
      clinicalNote: clinicalNote || notes || '',
      ...(clinicalQuestion ? { clinicalQuestion: String(clinicalQuestion).slice(0, 300) } : {}),
      ...(relevantHistory ? { relevantHistory: String(relevantHistory).slice(0, 1000) } : {}),
      ...(safety && typeof safety === 'object' ? { safety } : {}),
      ...(safetyNote ? { safetyNote: String(safetyNote).slice(0, 500) } : {}),
      ...(caregiver !== undefined ? { caregiver } : {}),
      ...(Array.isArray(attachments) ? { attachments } : {}),
      priority: priority || 'Routine',
      facilityId: facilityId || effectiveProviderId,
      providerId: effectiveProviderId,
      serviceId: effectiveServiceId,
      ...(Array.isArray(services) ? { services } : {}),
      facilityName: facilityName || OPEN_REFERRAL,
      facilityAddress: facilityAddress || '',
      facilityPrice: Number(facilityPrice) || 0,
      slot: slot || { date: '', time: '', display: '' },
      status: initialStatus,
      paymentStatus: 'Pending',
      referralLink,
      centreRequest,
      link: {
        sentAt: now.toISOString(),
        channels: resolvedChannels,
        lastChannel: resolvedChannels[0] || undefined,
        resendCount: 0,
        expiresAt: linkExpiresAt.toISOString(),
      },
    });

    const saved = await newReferral.save();

    if (draftId) {
      await Draft.deleteOne({ id: String(draftId), clinicianEmail: effectiveDoctorEmail }).catch(() => {});
    }

    const clinicianAuthToken = req.headers.authorization || '';

    if (isDirectBooking) {
      try {
        const scanTitle =
          saved.scanType && saved.bodyPart
            ? `${saved.scanType} (${saved.bodyPart})`
            : saved.scanType || 'Diagnostic Scan';
        const exactPrice = Number(saved.facilityPrice) || 0;

        const bookingData = {
          ...saved.toObject(),
          patientId,
          serviceName: scanTitle,
          price: exactPrice,
          amount: exactPrice,
          facilityPrice: exactPrice,
          notes: notes || clinicalNote,
          formData: {
            serviceName: scanTitle,
            scanType: saved.scanType || '',
            bodyPart: saved.bodyPart || '',
            facilityName: saved.facilityName || '',
            facilityPrice: exactPrice,
            price: exactPrice,
            amount: exactPrice,
            referralId: saved.referralId || '',
            ...(formData && typeof formData === 'object' ? formData : {}),
          },
        };
        let clinicianBookResult = await bookClinicianAppointment(bookingData, clinicianAuthToken);

        if (!clinicianBookResult.success) {
          try {
            const doctorUser = await User.findOne({ email: effectiveDoctorEmail });
            const doctorId = doctorUser?.id || String(doctorUser?._id || '');
            const systemToken = jwt.sign(
              { userId: doctorId, role: 'clinician', user_type: 'Clinician' },
              getJwtSecret(),
              { expiresIn: '1h' }
            );
            clinicianBookResult = await bookClinicianAppointment(bookingData, systemToken);
          } catch (retryTokenErr) {
            console.warn('Could not generate fallback clinician token:', retryTokenErr.message);
          }
        }

        if (clinicianBookResult.success) {
          saved.clinicianAppointmentId = clinicianBookResult.clinicianAppointmentId;
          saved.patientAppointmentId = clinicianBookResult.clinicianAppointmentId;
          saved.clinicianSyncStatus = 'Synced';
          saved.patientSyncStatus = 'Synced';
        } else {
          const patientSyncResult = await syncReferralToPatientApp(saved);
          if (patientSyncResult.success) {
            saved.patientAppointmentId = patientSyncResult.patientAppointmentId;
            saved.patientSyncStatus = 'Synced';
            saved.clinicianSyncStatus = 'Synced';
          } else {
            saved.clinicianSyncStatus = 'Failed';
            saved.clinicianSyncError = clinicianBookResult.error;
            saved.patientSyncStatus = 'Failed';
            saved.patientSyncError = patientSyncResult.error;
          }
        }
        await saved.save().catch(() => null);
      } catch (clinicianErr) {
        console.warn('Clinician API booking warning:', clinicianErr.message);
        saved.clinicianSyncStatus = 'Failed';
        saved.clinicianSyncError = clinicianErr.message;
        await saved.save().catch(() => null);
      }
    } else {
      try {
        const syncResult = await syncReferralToPatientApp(saved);
        saved.patientSyncStatus = syncResult.patientSyncStatus;
        if (syncResult.patientAppointmentId) {
          saved.patientAppointmentId = syncResult.patientAppointmentId;
        }
        if (syncResult.error) {
          saved.patientSyncError = syncResult.error;
        }
        await saved.save().catch(() => null);
      } catch (syncErr) {
        saved.patientSyncStatus = 'Failed';
        saved.patientSyncError = syncErr.message;
        await saved.save().catch(() => null);
      }
    }

    if (effectivePatientEmail) {
      try {
        await sendPatientReferralEmail({
          toEmail: effectivePatientEmail,
          patientName: saved.patientName,
          doctorName: saved.doctorName,
          doctorSpecialty: saved.doctorSpecialty,
          doctorPractice: saved.doctorPractice,
          referralId: saved.referralId,
          scanType: saved.scanType,
          bodyPart: saved.bodyPart,
          contrastOption: saved.contrastOption,
          facilityName: saved.facilityName,
          slotDisplay: saved.slot?.display || '',
          price: saved.facilityPrice,
          referralLink: saved.referralLink,
        });
      } catch (mailErr) {
        console.warn('Error sending referral email to patient:', mailErr.message);
      }
    }

    return res.status(201).json({
      success: true,
      message: 'Referral created and patient notification dispatched successfully',
      referral: saved,
    });
  } catch (error) {
    console.error('Create referral error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to create referral',
    });
  }
};

/**
 * 2. Get Referrals (strictly scoped to the authenticated clinician)
 * GET /api/referrals
 */
export const getReferrals = async (req, res) => {
  try {
    const { doctorEmail, patientEmail, search } = req.query;
    const filter = {};

    const authenticatedDoctorEmail = (req.user?.email || doctorEmail || '').toLowerCase().trim();
    if (!authenticatedDoctorEmail) {
      return res.status(200).json({
        success: true,
        count: 0,
        uniquePatientCount: 0,
        referrals: [],
      });
    }

    const escapedDoctorEmail = authenticatedDoctorEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.doctorEmail = { $regex: new RegExp(`^${escapedDoctorEmail}$`, 'i') };

    if (patientEmail) {
      filter.patientEmail = patientEmail.toLowerCase().trim();
    }
    if (search) {
      const q = search.trim();
      filter.$or = [
        { referralId: { $regex: q, $options: 'i' } },
        { patientName: { $regex: q, $options: 'i' } },
        { scanType: { $regex: q, $options: 'i' } },
        { bodyPart: { $regex: q, $options: 'i' } },
      ];
    }

    const referrals = await Referral.find(filter).sort({ createdAt: -1 }).lean();

    if (referrals.length > 0 && mongoose.connection.readyState === 1) {
      const apptIds = [];
      const refIds = [];
      referrals.forEach((ref) => {
        if (ref.paymentStatus !== 'Paid') {
          if (ref.patientAppointmentId) apptIds.push(ref.patientAppointmentId);
          if (ref.clinicianAppointmentId) apptIds.push(ref.clinicianAppointmentId);
          if (ref.referralId) refIds.push(ref.referralId);
        }
      });

      if (apptIds.length > 0 || refIds.length > 0) {
        try {
          const appointmentsCol = mongoose.connection.db.collection('appointments');
          const paidAppts = await appointmentsCol
            .find({
              $or: [
                { id: { $in: apptIds } },
                { 'formData.identificationNumber': { $in: refIds } },
                { 'formData.referralId': { $in: refIds } },
              ],
              'payment.status': 'completed',
            })
            .toArray();

          if (paidAppts.length > 0) {
            for (const appt of paidAppts) {
              for (const ref of referrals) {
                const isMatch =
                  ref.patientAppointmentId === appt.id ||
                  ref.clinicianAppointmentId === appt.id ||
                  ref.referralId === appt.formData?.identificationNumber ||
                  ref.referralId === appt.formData?.referralId;

                if (isMatch && ref.paymentStatus !== 'Paid') {
                  ref.status = 'Confirmed';
                  ref.paymentStatus = 'Paid';
                  ref.paymentDetails = {
                    paidAt: appt.payment?.paidAt || new Date(),
                    reference: appt.payment?.paystackReference,
                    method: appt.payment?.method || 'Paystack',
                  };
                  await Referral.updateOne(
                    { _id: ref._id },
                    {
                      $set: {
                        status: 'Confirmed',
                        paymentStatus: 'Paid',
                        paymentDetails: ref.paymentDetails,
                        updatedAt: new Date(),
                      },
                    }
                  );
                  await recordCommissionForPaidReferral(ref);
                  await createNotice({
                    doctorEmail: ref.doctorEmail,
                    kind: 'paid',
                    title: `${ref.patientName} paid for their scan`,
                    body: ref.facilityName,
                    path: `/referrals/${ref.referralId}`,
                  });
                }
              }
            }
          }
        } catch (syncErr) {
          console.warn('Auto-sync referrals with appointments error:', syncErr.message);
        }
      }
    }

    const uniquePatients = new Set(
      referrals
        .map((r) => (r.patientEmail || r.patientPhone || r.patientName || '').toLowerCase().trim())
        .filter(Boolean)
    );

    const normalizedReferrals = referrals.map(normalizeReferralDoc);

    return res.status(200).json({
      success: true,
      count: normalizedReferrals.length,
      uniquePatientCount: uniquePatients.size,
      referrals: normalizedReferrals,
    });
  } catch (error) {
    console.error('Get referrals error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to fetch referrals',
    });
  }
};

/**
 * 3. Get Single Referral by ID (for patient checkout or authenticated doctor)
 * GET /api/referrals/:id
 */
export const getReferralById = async (req, res) => {
  try {
    const { id } = req.params;
    const referral = await Referral.findOne(findReferralQuery(id)).lean();

    if (!referral) {
      return res.status(404).json({
        success: false,
        message: `Referral ${id} not found`,
      });
    }

    if (referral.paymentStatus !== 'Paid' && mongoose.connection.readyState === 1) {
      try {
        const appointmentsCol = mongoose.connection.db.collection('appointments');
        const queryConditions = [
          referral.patientAppointmentId ? { id: referral.patientAppointmentId } : null,
          referral.clinicianAppointmentId ? { id: referral.clinicianAppointmentId } : null,
          referral.referralId ? { 'formData.identificationNumber': referral.referralId } : null,
          referral.referralId ? { 'formData.referralId': referral.referralId } : null,
        ].filter(Boolean);

        if (queryConditions.length > 0) {
          const paidAppt = await appointmentsCol.findOne({
            $or: queryConditions,
            'payment.status': 'completed',
          });

          if (paidAppt) {
            referral.status = 'Confirmed';
            referral.paymentStatus = 'Paid';
            referral.paymentDetails = {
              paidAt: paidAppt.payment?.paidAt || new Date(),
              reference: paidAppt.payment?.paystackReference,
              method: paidAppt.payment?.method || 'Paystack',
            };
            await Referral.updateOne(
              { _id: referral._id },
              {
                $set: {
                  status: 'Confirmed',
                  paymentStatus: 'Paid',
                  paymentDetails: referral.paymentDetails,
                  updatedAt: new Date(),
                },
              }
            );
            await recordCommissionForPaidReferral(referral);
          }
        }
      } catch (syncErr) {
        console.warn('Auto-sync referral by ID error:', syncErr.message);
      }
    }

    // Track first patient link open when requested publicly
    const hasAuthHeader = Boolean(req.headers.authorization?.startsWith('Bearer '));
    if (!hasAuthHeader && !referral.link?.openedAt && referral.status !== 'Cancelled') {
      const openedAt = new Date().toISOString();
      await Referral.updateOne(
        { _id: referral._id, 'link.openedAt': { $exists: false } },
        { $set: { 'link.openedAt': openedAt } }
      ).catch(() => {});
      void createNotice({
        doctorEmail: referral.doctorEmail,
        kind: 'link_opened',
        title: `${referral.patientName} opened their referral link`,
        path: `/referrals/${referral.referralId}`,
      });
    }

    // Public checkout view omits clinical notes/safety details unless authenticated
    if (!hasAuthHeader) {
      const publicReferral = {
        _id: referral._id,
        referralId: referral.referralId,
        doctorName: referral.doctorName,
        doctorSpecialty: referral.doctorSpecialty,
        doctorPractice: referral.doctorPractice,
        patientName: referral.patientName,
        scanType: referral.scanType,
        bodyPart: referral.bodyPart,
        bodyParts: referral.bodyParts,
        contrastOption: referral.contrastOption,
        priority: referral.priority,
        facilityId: referral.facilityId,
        providerId: referral.providerId,
        serviceId: referral.serviceId,
        services: referral.services,
        facilityName: referral.facilityName,
        facilityAddress: referral.facilityAddress,
        facilityPrice: referral.facilityPrice,
        slot: referral.slot,
        status: referral.status,
        paymentStatus: referral.paymentStatus,
        centreRequest: referral.centreRequest,
        referralLink: referral.referralLink,
        createdAt: referral.createdAt,
      };
      return res.status(200).json({ success: true, referral: publicReferral });
    }

    return res.status(200).json({ success: true, referral });
  } catch (error) {
    console.error('Get referral by ID error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to fetch referral',
    });
  }
};

/**
 * 3b. Edit Referral (Phase 3)
 * PATCH /api/referrals/:id
 */
export const patchReferral = async (req, res) => {
  try {
    const { id } = req.params;
    const doctorEmail = String(req.user?.email || '').toLowerCase().trim();
    const referral = await Referral.findOne(findReferralQuery(id));
    if (!referral) {
      return res.status(404).json({ success: false, message: 'Referral not found' });
    }
    if (referral.doctorEmail.toLowerCase().trim() !== doctorEmail) {
      return res.status(403).json({ success: false, message: 'Not authorized to edit this referral.' });
    }
    if (
      referral.paymentStatus === 'Paid' ||
      referral.status === 'Cancelled' ||
      referral.status === 'Expired' ||
      (referral.facilityName && referral.facilityName !== OPEN_REFERRAL && referral.slot?.date)
    ) {
      return res.status(409).json({
        success: false,
        message: 'This referral can no longer be changed: the patient has booked or paid, or it was cancelled.',
      });
    }

    const body = req.body || {};
    const editableFields = [
      'patientName',
      'patientEmail',
      'patientPhone',
      'patientGender',
      'patientDob',
      'patientAddress',
      'scanType',
      'bodyPart',
      'bodyParts',
      'contrastOption',
      'clinicalNote',
      'clinicalQuestion',
      'relevantHistory',
      'priority',
      'safety',
      'safetyNote',
      'caregiver',
      'attachments',
    ];
    for (const key of editableFields) {
      if (body[key] !== undefined) {
        referral[key] = body[key];
      }
    }
    if (Array.isArray(body.bodyParts) && body.bodyParts.length > 0 && !body.bodyPart) {
      referral.bodyPart = body.bodyParts.join(', ');
    }
    referral.editedAt = new Date();
    await referral.save();

    return res.status(200).json({ success: true, referral });
  } catch (error) {
    console.error('patchReferral error:', error);
    return res.status(500).json({ success: false, message: 'Failed to update referral.' });
  }
};

/**
 * 3c. Cancel Referral (Phase 3)
 * POST /api/referrals/:id/cancel
 */
export const cancelReferral = async (req, res) => {
  try {
    const { id } = req.params;
    const doctorEmail = String(req.user?.email || '').toLowerCase().trim();
    const referral = await Referral.findOne(findReferralQuery(id));
    if (!referral) {
      return res.status(404).json({ success: false, message: 'Referral not found' });
    }
    if (referral.doctorEmail.toLowerCase().trim() !== doctorEmail) {
      return res.status(403).json({ success: false, message: 'Not authorized to cancel this referral.' });
    }
    if (referral.paymentStatus === 'Paid' || referral.status === 'Paid') {
      return res.status(409).json({
        success: false,
        message: 'The patient has paid, so this referral cannot be cancelled here. Contact support for a refund.',
      });
    }
    if (referral.status === 'Cancelled') {
      return res.status(409).json({ success: false, message: 'This referral is already cancelled.' });
    }

    referral.status = 'Cancelled';
    referral.cancelledAt = new Date();
    referral.cancelReason = String(req.body?.reason || '').trim().slice(0, 200);
    await referral.save();

    if (referral.patientEmail) {
      void sendPlainNotificationEmail({
        toEmail: referral.patientEmail,
        subject: `Referral ${referral.referralId} cancelled · ResQ Health`,
        title: 'Referral cancelled',
        paragraphs: [
          `Hello ${referral.patientName}, your referral #${referral.referralId} from Dr ${referral.doctorName || 'your clinician'} has been cancelled${referral.cancelReason ? `: ${referral.cancelReason}` : '.'}`,
          'Please contact your clinician if you have any questions.',
        ],
      });
    }

    return res.status(200).json({ success: true, referral });
  } catch (error) {
    console.error('cancelReferral error:', error);
    return res.status(500).json({ success: false, message: 'Failed to cancel referral.' });
  }
};

/**
 * 3d. Book / Re-book a centre for an existing referral (Phase 4)
 * POST /api/referrals/:id/book
 */
export const bookReferral = async (req, res) => {
  try {
    const { id } = req.params;
    const doctorEmail = String(req.user?.email || '').toLowerCase().trim();
    const referral = await Referral.findOne(findReferralQuery(id));
    if (!referral) {
      return res.status(404).json({ success: false, message: 'Referral not found' });
    }
    if (referral.doctorEmail.toLowerCase().trim() !== doctorEmail) {
      return res.status(403).json({ success: false, message: 'Not authorized to book this referral.' });
    }
    if (referral.paymentStatus === 'Paid' || referral.status === 'Cancelled') {
      return res.status(409).json({
        success: false,
        error: 'not_bookable',
        message: 'This referral is paid or cancelled, so it cannot be booked again here.',
      });
    }

    const { providerId, serviceId, serviceIds, slot } = req.body || {};
    if (!providerId || !serviceId || !slot?.date || !slot?.time) {
      return res.status(400).json({
        success: false,
        message: 'providerId, serviceId, and slot (date, time) are required.',
      });
    }

    const ids = Array.isArray(serviceIds) && serviceIds.length > 0 ? serviceIds.map(String) : [String(serviceId)];
    const centre = await getMappedCentreOption(providerId);
    if (!centre) {
      return res.status(404).json({ success: false, message: 'Centre not found.' });
    }

    const bookedSet = await fetchBookedSlotsSet(providerId, slot.date, slot.date);
    if (bookedSet.has(`${slot.date}|${String(slot.time).toUpperCase()}`)) {
      const days = (await getFreeDaysForCentre(providerId, ids, slot.date, 7)) || [];
      return res.status(409).json({
        success: false,
        error: 'slot_taken',
        message: 'That time was just taken.',
        days,
      });
    }

    const pickedServices = ids
      .map((sid) => centre.services.find((s) => s.serviceId === sid))
      .filter(Boolean);
    const totalPrice = pickedServices.reduce((n, s) => n + (Number(s.price) || 0), 0);

    referral.providerId = centre.providerId;
    referral.facilityId = centre.providerId;
    referral.serviceId = String(serviceId);
    referral.services = pickedServices.map((s) => ({
      serviceId: s.serviceId,
      name: s.name,
      bodyPart: s.bodyPart || null,
      price: s.price,
    }));
    referral.facilityName = centre.name;
    referral.facilityAddress = [centre.address?.street, centre.address?.city].filter(Boolean).join(', ');
    referral.facilityPrice = totalPrice;
    referral.slot = {
      date: slot.date,
      time: slot.time,
      display: slot.display || `${slot.date} at ${slot.time}`,
    };
    referral.bookingEvents = [];
    referral.centreRequest = centre.instantBooking
      ? null
      : { confirmBy: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(), acceptedAt: null };
    referral.status = centre.instantBooking ? 'Confirmed' : 'Booking in Progress';

    const clinicianAuthToken = req.headers.authorization || '';
    const bookRes = await bookClinicianAppointment(referral.toObject(), clinicianAuthToken).catch(
      (e) => ({ success: false, error: e.message })
    );
    if (bookRes.success) {
      referral.clinicianAppointmentId = bookRes.clinicianAppointmentId;
      referral.patientAppointmentId = bookRes.clinicianAppointmentId;
      referral.clinicianSyncStatus = 'Synced';
      referral.patientSyncStatus = 'Synced';
    } else {
      const fallback = await syncReferralToPatientApp(referral).catch((e) => ({
        success: false,
        error: e.message,
      }));
      if (fallback.success) {
        referral.patientAppointmentId = fallback.patientAppointmentId;
        referral.patientSyncStatus = 'Synced';
        referral.clinicianSyncStatus = 'Synced';
      } else {
        referral.clinicianSyncStatus = 'Failed';
        referral.clinicianSyncError = bookRes.error || fallback.error || '';
      }
    }

    await referral.save();
    return res.status(200).json({ success: true, referral });
  } catch (error) {
    console.error('bookReferral error:', error);
    return res.status(500).json({ success: false, message: 'Failed to book referral.' });
  }
};

/**
 * 4. Pay / Confirm Referral
 * POST /api/referrals/:id/pay
 */
export const payReferral = async (req, res) => {
  try {
    const { id } = req.params;
    const { paymentMethod, reference } = req.body || {};

    const referral = await Referral.findOne(findReferralQuery(id));
    if (!referral) {
      return res.status(404).json({
        success: false,
        message: `Referral ${id} not found`,
      });
    }
    if (referral.status === 'Cancelled') {
      return res.status(409).json({
        success: false,
        message: 'This referral was cancelled.',
      });
    }
    if (referral.centreRequest && !referral.centreRequest.acceptedAt) {
      return res.status(409).json({
        success: false,
        error: 'not_accepted',
        message: 'Waiting for the centre to confirm before payment.',
      });
    }

    if (process.env.NODE_ENV === 'production' && !reference) {
      return res.status(400).json({
        success: false,
        message: 'A verified payment reference is required.',
      });
    }

    let verifiedMethod = paymentMethod || 'Card Payment';
    let verifiedPaidAt = new Date();
    if (reference && process.env.PAYSTACK_SECRET_KEY) {
      const check = await verifyPaystackReference(reference);
      if (check.verified === false && process.env.NODE_ENV === 'production') {
        return res.status(400).json({
          success: false,
          message: check.message || 'Payment reference could not be verified.',
        });
      }
      if (check.verified) {
        verifiedMethod = check.method || verifiedMethod;
        verifiedPaidAt = check.paidAt || verifiedPaidAt;
      }
    }

    referral.status = 'Confirmed';
    referral.paymentStatus = 'Paid';
    referral.paymentDetails = {
      method: verifiedMethod,
      reference: reference || `PAY-${Date.now()}`,
      paidAt: verifiedPaidAt,
    };

    await referral.save();
    await recordCommissionForPaidReferral(referral);
    await createNotice({
      doctorEmail: referral.doctorEmail,
      kind: 'paid',
      title: `${referral.patientName} paid for their scan`,
      body: referral.facilityName,
      path: `/referrals/${referral.referralId}`,
    });

    try {
      await confirmPatientAppBooking(referral, { paymentMethod: verifiedMethod, reference });
    } catch (confirmErr) {
      console.warn('Patient API booking confirmation warning:', confirmErr.message);
    }

    return res.status(200).json({
      success: true,
      message: 'Payment completed successfully and booking confirmed!',
      referral,
    });
  } catch (error) {
    console.error('Pay referral error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to complete payment',
    });
  }
};

/**
 * 5. Get Clinician Booked Appointments
 * GET /api/referrals/clinician-appointments
 */
export const getClinicianAppointmentsProxy = async (req, res) => {
  try {
    const clinicianAuthToken = req.headers.authorization || '';
    const userEmail = (req.user?.email || '').toLowerCase().trim();

    if (!userEmail) {
      return res.status(200).json({
        success: true,
        appointments: [],
        count: 0,
      });
    }

    const escapedEmail = userEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const emailRegex = new RegExp(`^${escapedEmail}$`, 'i');

    let externalResult = null;
    try {
      externalResult = await getClinicianAppointments(clinicianAuthToken);
    } catch (fetchErr) {
      externalResult = { success: false, appointments: [], error: fetchErr.message };
    }

    const localAppointments = [];
    const seenIds = new Set();

    if (mongoose.connection.readyState === 1) {
      try {
        const db = mongoose.connection.db;
        const appointmentsCol = db.collection('appointments');
        const query = {
          $or: [
            { 'formData.clinicianEmail': { $regex: emailRegex } },
            { clinicianEmail: { $regex: emailRegex } },
            { doctorEmail: { $regex: emailRegex } },
          ],
        };

        const dbAppts = await appointmentsCol
          .find(query)
          .sort({ appointment_date: -1, created_at: -1, createdAt: -1 })
          .toArray();

        const providerIds = [
          ...new Set(dbAppts.map((a) => a.provider_id || a.providerId).filter(Boolean).map(String)),
        ];
        const serviceIds = [
          ...new Set(dbAppts.map((a) => a.service_id || a.serviceId).filter(Boolean).map(String)),
        ];
        const [providersList, servicesList] = await Promise.all([
          providerIds.length
            ? db
                .collection('providers')
                .find({ id: { $in: providerIds } })
                .project({ id: 1, name: 1, facility_name: 1 })
                .toArray()
                .catch(() => [])
            : Promise.resolve([]),
          serviceIds.length
            ? db
                .collection('services')
                .find({ id: { $in: serviceIds } })
                .project({ id: 1, name: 1, scan_type: 1, body_part: 1 })
                .toArray()
                .catch(() => [])
            : Promise.resolve([]),
        ]);
        const providerById = new Map(providersList.map((p) => [String(p.id), p]));
        const serviceById = new Map(servicesList.map((s) => [String(s.id), s]));

        dbAppts.forEach((app) => {
          const id = String(app.id || app._id);
          seenIds.add(id);
          const rawDate = app.slot?.date || app.date || app.appointment_date || '';
          const apptDate = toIsoDateYmd(rawDate);
          const apptTime = String(app.slot?.time || app.start_time || '');
          const prov = providerById.get(String(app.provider_id || app.providerId || ''));
          const svc = serviceById.get(String(app.service_id || app.serviceId || ''));

          localAppointments.push({
            _id: app._id,
            id,
            appointmentId: id,
            patientName: app.patientName || app.formData?.patientName || 'Unknown Patient',
            patientEmail: app.patientEmail || app.formData?.patientEmail || '',
            patientPhone: app.patientPhone || app.formData?.patientPhone || '',
            scanType:
              app.scanType ||
              app.formData?.scanType ||
              app.serviceName ||
              svc?.scan_type ||
              svc?.name ||
              'Diagnostic Scan',
            bodyPart: app.bodyPart || app.formData?.bodyPart || svc?.body_part || '',
            facilityName:
              app.facilityName ||
              app.formData?.facilityName ||
              prov?.facility_name ||
              prov?.name ||
              'Diagnostic Center',
            slot: {
              date: apptDate,
              time: apptTime,
              display:
                app.slot?.display ||
                (apptDate && apptTime ? `${apptDate} at ${apptTime}` : apptDate || ''),
            },
            date: apptDate,
            start_time: apptTime,
            end_time: app.end_time || '',
            status: app.status || 'Confirmed',
            paymentStatus:
              app.payment?.status === 'completed' ? 'Paid' : app.paymentStatus || 'Pending',
            referralId: app.formData?.referralId || app.formData?.identificationNumber || '',
            createdAt: app.createdAt || app.created_at || new Date().toISOString(),
            source: 'appointments_db',
          });
        });
      } catch (colErr) {
        console.warn('⚠️ [ClinicianAppointments] Error querying appointments collection:', colErr.message);
      }

      try {
        const clinicianRefs = await Referral.find({ doctorEmail: { $regex: emailRegex } })
          .sort({ createdAt: -1 })
          .lean();

        clinicianRefs.forEach((ref) => {
          if (ref.status === 'Draft' || ref.status === 'Expired' || ref.status === 'Cancelled') return;
          const hasBookedAppointment =
            Boolean(ref.clinicianAppointmentId) ||
            Boolean(ref.patientAppointmentId) ||
            Boolean(ref.slot?.date) ||
            ['Booking in Progress', 'Confirmed', 'Completed', 'Report Ready', 'Paid'].includes(ref.status);
          if (!hasBookedAppointment) return;

          const apptId = ref.clinicianAppointmentId || ref.patientAppointmentId || ref.referralId;
          if (seenIds.has(String(apptId)) || seenIds.has(String(ref.referralId))) {
            return;
          }
          seenIds.add(String(apptId));
          seenIds.add(String(ref.referralId));

          localAppointments.push({
            _id: ref._id,
            id: apptId,
            appointmentId: apptId,
            referralId: ref.referralId,
            patientName: ref.patientName || 'Unknown Patient',
            patientEmail: ref.patientEmail || '',
            patientPhone: ref.patientPhone || '',
            scanType: ref.scanType || 'Diagnostic Scan',
            bodyPart: ref.bodyPart || '',
            facilityName: ref.facilityName || 'Diagnostic Center',
            facilityAddress: ref.facilityAddress || '',
            facilityPrice: ref.facilityPrice || 0,
            slot: ref.slot || { date: '', time: '', display: '' },
            date: ref.slot?.date || (ref.createdAt ? new Date(ref.createdAt).toISOString().split('T')[0] : ''),
            start_time: ref.slot?.time || '',
            status: ref.status || 'Confirmed',
            paymentStatus: ref.paymentStatus || 'Pending',
            createdAt: ref.createdAt,
            source: 'referral_db',
          });
        });
      } catch (refErr) {
        console.warn('⚠️ [ClinicianAppointments] Error querying referrals fallback:', refErr.message);
      }
    }

    let finalAppointments = [];
    if (
      externalResult &&
      externalResult.success &&
      Array.isArray(externalResult.appointments) &&
      externalResult.appointments.length > 0
    ) {
      const clinicianExternalAppts = externalResult.appointments.filter((a) => {
        const cEmail = (
          a.clinicianEmail ||
          a.doctorEmail ||
          a.formData?.clinicianEmail ||
          a.formData?.doctorEmail ||
          ''
        )
          .toLowerCase()
          .trim();
        const matchesLocalRef = localAppointments.some(
          (la) =>
            (la.referralId && a.referralId && String(la.referralId) === String(a.referralId)) ||
            (la.id && a.id && String(la.id) === String(a.id))
        );
        return cEmail === userEmail || matchesLocalRef;
      });

      const externalIds = new Set();
      clinicianExternalAppts.forEach((a) => {
        const id = String(a.id || a._id || a.referralId || '');
        if (id) externalIds.add(id);
      });

      finalAppointments = [
        ...clinicianExternalAppts,
        ...localAppointments.filter((la) => {
          const laId = String(la.id || la._id || la.referralId || '');
          return laId && !externalIds.has(laId);
        }),
      ];
    } else {
      finalAppointments = localAppointments;
    }

    return res.status(200).json({
      success: true,
      appointments: finalAppointments,
      count: finalAppointments.length,
      fallbackUsed: !(externalResult && externalResult.success),
      ...(externalResult?.error ? { syncNotice: externalResult.error } : {}),
    });
  } catch (error) {
    console.error('Get clinician appointments proxy error:', error);
    return res.status(200).json({
      success: true,
      appointments: [],
      count: 0,
      message: error.message || 'Failed to fetch clinician appointments',
    });
  }
};
