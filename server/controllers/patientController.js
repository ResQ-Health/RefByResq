import { User } from '../models/User.js';
import { Referral } from '../models/Referral.js';

const formatDob = (raw) => {
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const [y, m, d] = raw.split('-');
    return `${m}/${d}/${y}`;
  }
  return raw;
};

// 1. Lookup patient by email from users collection or clinician's referrals
export const lookupPatient = async (req, res) => {
  try {
    const rawEmail = req.query.email || req.body?.email || '';
    if (!rawEmail || typeof rawEmail !== 'string') {
      return res.status(400).json({ success: false, message: 'Email query parameter is required' });
    }

    const email = rawEmail.toLowerCase().trim();
    if (!email) {
      return res.status(400).json({ success: false, message: 'Email is required' });
    }

    const escapedEmail = email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const emailRegex = new RegExp(`^${escapedEmail}$`, 'i');

    const user = await User.findOne({
      $or: [
        { email: emailRegex },
        { 'contact_details.email_address': emailRegex },
      ],
    });

    if (user) {
      const first = user.personal_details?.first_name || '';
      const last = user.personal_details?.last_name || '';
      const compositeName = `${first} ${last}`.trim();
      const fullName = user.full_name || user.fullname || compositeName || 'ResQ Patient';

      const gender = user.gender || user.personal_details?.gender || '';
      const rawDob = user.dob || user.date_of_birth || user.personal_details?.date_of_birth || '';
      const dob = formatDob(rawDob);

      const phone =
        user.phone_number ||
        user.phoneNumber ||
        user.contact_details?.phone_number ||
        '';

      const address =
        user.address ||
        user.location_details?.address ||
        (user.location_details?.city
          ? `${user.location_details.city}, ${user.location_details.state || ''}`
          : '');

      return res.status(200).json({
        success: true,
        found: true,
        patient: {
          id: user.id || user._id,
          fullName,
          gender: gender ? gender.charAt(0).toUpperCase() + gender.slice(1).toLowerCase() : '',
          dob,
          email: user.email || email,
          phone,
          address,
          source: 'user_account',
        },
      });
    }

    const doctorEmail = String(req.user?.email || '').toLowerCase().trim();
    const referral = await Referral.findOne({
      patientEmail: emailRegex,
      ...(doctorEmail ? { doctorEmail } : {}),
    }).sort({ createdAt: -1 });

    if (referral) {
      return res.status(200).json({
        success: true,
        found: true,
        patient: {
          id: referral._id,
          fullName: referral.patientName || '',
          gender: referral.patientGender || '',
          dob: referral.patientDob || '',
          email: referral.patientEmail || email,
          phone: referral.patientPhone || '',
          address: referral.patientAddress || '',
          source: 'previous_referral',
        },
      });
    }

    return res.status(200).json({
      success: true,
      found: false,
      message: 'No existing patient profile found for this email address.',
    });
  } catch (error) {
    console.error('Patient lookup error:', error);
    res.status(500).json({ success: false, message: error.message || 'Error looking up patient' });
  }
};

// 2. Get patient directory: clinician's referred patients + registered ResQ patient accounts (for lookup/directory)
export const getPatients = async (req, res) => {
  try {
    const doctorEmail = String(req.user?.email || '').toLowerCase().trim();
    if (!doctorEmail) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }

    const escaped = doctorEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const referrals = await Referral.find({
      doctorEmail: { $regex: new RegExp(`^${escaped}$`, 'i') },
    })
      .sort({ createdAt: -1 })
      .lean();

    const patientsMap = new Map();

    const toInitials = (name) =>
      String(name || 'Patient')
        .split(' ')
        .map((p) => p[0])
        .filter(Boolean)
        .slice(0, 2)
        .join('')
        .toUpperCase() || 'P';

    referrals.forEach((ref) => {
      const email = (ref.patientEmail || '').toLowerCase().trim();
      const phone = (ref.patientPhone || '').trim();
      const key = email || phone || (ref.patientName || '').toLowerCase().trim();
      if (!key) return;

      if (!patientsMap.has(key)) {
        const name = ref.patientName || 'Patient';
        patientsMap.set(key, {
          id: String(ref._id),
          name,
          email,
          gender: ref.patientGender || 'Not specified',
          dob: ref.patientDob || '',
          phone,
          address: ref.patientAddress || '',
          createdRelative: 'Referred',
          createdDate: ref.createdAt
            ? new Date(ref.createdAt).toLocaleDateString('en-GB', {
                day: '2-digit',
                month: 'short',
                year: 'numeric',
              })
            : 'On file',
          initials: toInitials(name),
          referredByMe: true,
        });
      }
    });

    // Include registered ResQ patient accounts just like the legacy clinician portal
    const users = await User.find({
      user_type: {
        $nin: [
          'Clinician',
          'clinician',
          'DiagnosticProvider',
          'diagnosticprovider',
          'Doctor',
          'doctor',
          'Admin',
          'admin',
        ],
      },
      email: { $not: /@resq\.com$/i },
    })
      .sort({ createdAt: -1 })
      .limit(500)
      .lean();

    users.forEach((u) => {
      const email = (u.email || u.contact_details?.email_address || '').toLowerCase().trim();
      const phone =
        u.phone_number || u.phoneNumber || u.contact_details?.phone_number || '';
      const key = email || phone;
      if (!key || patientsMap.has(key)) return;

      const first = u.personal_details?.first_name || '';
      const last = u.personal_details?.last_name || '';
      const compositeName = `${first} ${last}`.trim();
      const name = u.full_name || u.fullname || compositeName || 'Patient';

      patientsMap.set(key, {
        id: u.id || String(u._id),
        name,
        email,
        gender: u.gender || u.personal_details?.gender || 'Not specified',
        dob: formatDob(u.dob || u.date_of_birth || u.personal_details?.date_of_birth || ''),
        phone,
        address: u.address || u.location_details?.address || '',
        createdRelative: 'Registered',
        createdDate: u.createdAt
          ? new Date(u.createdAt).toLocaleDateString('en-GB', {
              day: '2-digit',
              month: 'short',
              year: 'numeric',
            })
          : 'On file',
        initials: toInitials(name),
        referredByMe: false,
      });
    });

    const patients = Array.from(patientsMap.values());
    res.status(200).json({
      success: true,
      patients,
      count: patients.length,
    });
  } catch (error) {
    console.error('Get patients error:', error);
    res.status(500).json({ success: false, message: error.message || 'Failed to fetch patients' });
  }
};
