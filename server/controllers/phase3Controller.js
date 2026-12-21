import { Draft } from '../models/Draft.js';
import { User } from '../models/User.js';
import { StoredFile } from '../models/StoredFile.js';
import {
  savePrivateFile,
  signFileUrl,
  sniffBufferMime,
  verifyFileSignature,
} from '../config/storage.js';
import { formatUserResponse } from './authController.js';

/* ───────────────────── Server Drafts ───────────────────── */

export const getDrafts = async (req, res) => {
  try {
    const email = String(req.user?.email || '').toLowerCase().trim();
    const docs = await Draft.find({ clinicianEmail: email }).sort({ updatedAt: -1 }).lean();
    const drafts = docs.map((d) => ({
      id: d.id,
      updatedAt: (d.updatedAt || new Date()).toISOString(),
      title: d.title || '',
      data: d.data || {},
    }));
    return res.status(200).json({ success: true, drafts });
  } catch (error) {
    console.error('getDrafts error:', error);
    return res.status(500).json({ success: false, message: 'Failed to load drafts.' });
  }
};

export const putDraft = async (req, res) => {
  try {
    const email = String(req.user?.email || '').toLowerCase().trim();
    const id = String(req.params.id || '').trim();
    if (!id) return res.status(400).json({ success: false, message: 'Draft id is required.' });

    const data = req.body?.data && typeof req.body.data === 'object' ? req.body.data : {};
    if (Buffer.byteLength(JSON.stringify(data), 'utf8') > 50 * 1024) {
      return res.status(413).json({ success: false, message: 'Draft too large.' });
    }

    const title = String(req.body?.title || '').slice(0, 160);
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    const doc = await Draft.findOneAndUpdate(
      { clinicianEmail: email, id },
      { $set: { title, data, expiresAt } },
      { upsert: true, new: true }
    ).lean();

    return res.status(200).json({
      success: true,
      draft: {
        id: doc.id,
        updatedAt: (doc.updatedAt || new Date()).toISOString(),
        title: doc.title || '',
        data: doc.data || {},
      },
    });
  } catch (error) {
    console.error('putDraft error:', error);
    return res.status(500).json({ success: false, message: 'Failed to save draft.' });
  }
};

export const deleteDraft = async (req, res) => {
  try {
    const email = String(req.user?.email || '').toLowerCase().trim();
    const id = String(req.params.id || '').trim();
    const deleted = await Draft.findOneAndDelete({ clinicianEmail: email, id });
    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Draft not found.' });
    }
    return res.status(200).json({ success: true });
  } catch (error) {
    console.error('deleteDraft error:', error);
    return res.status(500).json({ success: false, message: 'Failed to delete draft.' });
  }
};

/* ───────────────────── Attachments ───────────────────── */

export const uploadAttachment = async (req, res) => {
  try {
    const file = req.file;
    if (!file || !file.buffer) {
      return res.status(400).json({ success: false, message: 'Choose a file.' });
    }
    if (file.size > 10 * 1024 * 1024) {
      return res.status(413).json({ success: false, message: 'The file is larger than 10 MB.' });
    }
    const mime = sniffBufferMime(file.buffer);
    if (!mime || !['application/pdf', 'image/jpeg', 'image/png'].includes(mime)) {
      return res.status(415).json({ success: false, message: 'Use a PDF, JPG or PNG.' });
    }

    const saved = await savePrivateFile({
      ownerEmail: req.user?.email,
      kind: 'attachment',
      filename: file.originalname || 'attachment',
      mime,
      buffer: file.buffer,
      isPublic: false,
    });

    return res.status(201).json({
      success: true,
      attachment: {
        id: saved.fileId,
        name: String(file.originalname || 'file').slice(0, 120),
        size: saved.size,
        mime: saved.mime,
      },
    });
  } catch (error) {
    console.error('uploadAttachment error:', error);
    return res.status(500).json({ success: false, message: 'Failed to upload attachment.' });
  }
};

/* ───────────────────── Clinician Licence, Signature & Terms ───────────────────── */

export const uploadLicence = async (req, res) => {
  try {
    const file = req.file;
    if (!file || !file.buffer) {
      return res.status(400).json({ success: false, message: 'Attach a photo or PDF of your licence.' });
    }
    if (file.size > 5 * 1024 * 1024) {
      return res.status(413).json({ success: false, message: 'The file is larger than 5 MB.' });
    }
    const mime = sniffBufferMime(file.buffer);
    if (!mime || !['application/pdf', 'image/jpeg', 'image/png'].includes(mime)) {
      return res.status(415).json({ success: false, message: 'Use a PDF, JPG or PNG.' });
    }

    const user = await User.findOne({ email: String(req.user?.email || '').toLowerCase().trim() });
    if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });

    if (user.licenceFileId) {
      await StoredFile.deleteOne({ fileId: user.licenceFileId }).catch(() => {});
    }

    const saved = await savePrivateFile({
      ownerEmail: user.email,
      kind: 'licence',
      filename: file.originalname || 'licence',
      mime,
      buffer: file.buffer,
      isPublic: false,
    });

    const licenceNumber = String(req.body?.licenceNumber || req.body?.licenseNumber || '').trim().toUpperCase();
    const issuingBody = String(req.body?.issuingBody || '').trim();

    if (licenceNumber) {
      user.licenseNumber = licenceNumber;
      user.license_number = licenceNumber;
    }
    if (issuingBody) {
      user.licenceIssuingBody = issuingBody;
      user.metadata = { ...(user.metadata || {}), licenseIssuingBody: issuingBody };
    }
    user.licenceFileId = saved.fileId;
    user.licenceStatus = 'in_review';
    user.licenceNote = '';
    await user.save();

    return res.status(200).json({ success: true, user: formatUserResponse(user) });
  } catch (error) {
    console.error('uploadLicence error:', error);
    return res.status(500).json({ success: false, message: 'Failed to upload licence.' });
  }
};

export const updateSignature = async (req, res) => {
  try {
    const user = await User.findOne({ email: String(req.user?.email || '').toLowerCase().trim() });
    if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });

    if (req.body?.remove === 'signature') {
      if (user.signatureFileId) {
        await StoredFile.deleteOne({ fileId: user.signatureFileId }).catch(() => {});
      }
      user.signatureFileId = '';
      user.signatureUrl = '';
      await user.save();
      return res.status(200).json({ success: true, user: formatUserResponse(user) });
    }

    const file = req.file;
    if (!file || !file.buffer) {
      return res.status(400).json({ success: false, message: 'Draw your signature first.' });
    }
    if (file.size > 300 * 1024) {
      return res.status(413).json({ success: false, message: 'The signature image is too large.' });
    }
    const mime = sniffBufferMime(file.buffer);
    if (mime !== 'image/png') {
      return res.status(415).json({ success: false, message: 'Signature must be a PNG image.' });
    }

    if (user.signatureFileId) {
      await StoredFile.deleteOne({ fileId: user.signatureFileId }).catch(() => {});
    }

    const saved = await savePrivateFile({
      ownerEmail: user.email,
      kind: 'signature',
      filename: 'signature.png',
      mime,
      buffer: file.buffer,
      isPublic: false,
    });

    user.signatureFileId = saved.fileId;
    user.signatureUrl = signFileUrl(saved.fileId, { ttlSeconds: 3600 });
    await user.save();

    return res.status(200).json({ success: true, user: formatUserResponse(user) });
  } catch (error) {
    console.error('updateSignature error:', error);
    return res.status(500).json({ success: false, message: 'Failed to save signature.' });
  }
};

export const acceptTerms = async (req, res) => {
  try {
    const version = String(req.body?.version || '').trim();
    if (!version) {
      return res.status(400).json({ success: false, message: 'Terms version is required.' });
    }
    const user = await User.findOne({ email: String(req.user?.email || '').toLowerCase().trim() });
    if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });

    user.termsAcceptedVersion = version;
    user.termsAcceptedAt = new Date();
    await user.save();

    return res.status(200).json({ success: true, user: formatUserResponse(user) });
  } catch (error) {
    console.error('acceptTerms error:', error);
    return res.status(500).json({ success: false, message: 'Failed to save terms acceptance.' });
  }
};

/* ───────────────────── Signed & Public File Serving ───────────────────── */

export const serveSignedFile = async (req, res) => {
  try {
    const fileId = decodeURIComponent(String(req.params.fileId || ''));
    const { exp, sig } = req.query;
    if (!verifyFileSignature(fileId, exp, sig)) {
      return res.status(403).json({ success: false, message: 'File link expired or invalid.' });
    }
    const file = await StoredFile.findOne({ fileId });
    if (!file) return res.status(404).json({ success: false, message: 'File not found.' });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', `inline; filename="${file.filename.replace(/"/g, '')}"`);
    return res.status(200).send(file.data);
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Could not read file.' });
  }
};

export const servePublicFile = async (req, res) => {
  try {
    const fileId = decodeURIComponent(String(req.params.fileId || ''));
    const file = await StoredFile.findOne({ fileId, isPublic: true });
    if (!file) return res.status(404).json({ success: false, message: 'File not found.' });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.status(200).send(file.data);
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Could not read file.' });
  }
};
