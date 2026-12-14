const crypto = require('crypto');
const { validationResult } = require('express-validator');
const { supportTicketRepository, notificationRepository } = require('../repositories');
const emailService = require('../services/emailService');
const { getSupportEmail, SUPPORT_CATEGORY_LABELS } = require('../services/emailTemplates');
const { isValidUuid } = require('../utils/validators');
const logger = require('../utils/logger');

const SUPPORT_CATEGORIES = Object.keys(SUPPORT_CATEGORY_LABELS);

function sanitizePlainText(input, maxLen = 5000) {
  return String(input || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

function generateTicketNumber() {
  const now = new Date();
  const ymd = [
    now.getUTCFullYear(),
    String(now.getUTCMonth() + 1).padStart(2, '0'),
    String(now.getUTCDate()).padStart(2, '0'),
  ].join('');
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `RFX-SUP-${ymd}-${suffix}`;
}

function formatTicketForUser(t) {
  return {
    id: t.id,
    ticketNumber: t.ticket_number,
    name: t.name,
    email: t.email,
    category: t.category,
    categoryLabel: SUPPORT_CATEGORY_LABELS[t.category] || t.category,
    subject: t.subject,
    message: t.message,
    transactionReference: t.transaction_reference || null,
    status: t.status,
    resolvedAt: t.resolved_at || null,
    createdAt: t.created_at,
    updatedAt: t.updated_at,
  };
}

exports.submitTicket = async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: errors.array()[0]?.msg || 'Please check your support request details.',
        errors: errors.array(),
      });
    }

    const authUser = req.user || null;
    const rawName = sanitizePlainText(req.body.name || authUser?.fullName || '', 120);
    // Lock email to authenticated user's verified account email to prevent third-party inbox spoofing.
    const rawEmail = authUser?.email
      ? String(authUser.email).toLowerCase().trim()
      : sanitizePlainText(req.body.email || '', 255).toLowerCase();
    const category = String(req.body.category || '').trim();
    const subject = sanitizePlainText(req.body.subject, 200);
    const message = sanitizePlainText(req.body.message, 5000);
    const txRef = sanitizePlainText(req.body.transactionReference || '', 128) || null;

    if (!rawName) {
      return res.status(400).json({ success: false, message: 'Your name is required.' });
    }
    if (!rawEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
      return res.status(400).json({ success: false, message: 'A valid email address is required.' });
    }
    if (!SUPPORT_CATEGORIES.includes(category)) {
      return res.status(400).json({ success: false, message: 'Please select a valid support category.' });
    }
    if (!subject || subject.length < 3) {
      return res.status(400).json({ success: false, message: 'Subject must be at least 3 characters.' });
    }
    if (!message || message.length < 10) {
      return res.status(400).json({ success: false, message: 'Please provide more details (at least 10 characters).' });
    }

    const ticketNumber = generateTicketNumber();
    const ip = req.ip || req.headers['x-forwarded-for'] || null;

    const ticket = await supportTicketRepository.create({
      ticketNumber,
      userId: authUser ? authUser.id : null,
      name: rawName,
      email: rawEmail,
      category,
      subject,
      message,
      transactionReference: txRef,
      submittedIp: ip,
    });

    if (authUser) {
      try {
        await notificationRepository.create({
          userId: authUser.id,
          type: 'support_ticket_created',
          title: `Support Ticket ${ticket.ticket_number} Submitted`,
          message: `We received your support inquiry "${ticket.subject}". Our team will respond via ${getSupportEmail()}.`,
          metadata: {
            ticketId: ticket.id,
            ticketNumber: ticket.ticket_number,
            category: ticket.category,
          },
        });
      } catch (notifErr) {
        logger.warn(`Failed to store in-app support notification: ${notifErr.message}`);
      }
    }

    await emailService.sendSupportTicketEmails(ticket);

    return res.status(201).json({
      success: true,
      message: `Your support request has been received. Ticket reference: ${ticket.ticket_number}.`,
      supportEmail: getSupportEmail(),
      ticket: formatTicketForUser(ticket),
    });
  } catch (error) {
    logger.error('Submit support ticket error:', error);
    return res.status(500).json({
      success: false,
      message: `Could not submit support request right now. You can also email ${getSupportEmail()} directly.`,
    });
  }
};

exports.getMyTickets = async (req, res) => {
  try {
    const userId = req.user.id || req.user._id;
    const rows = await supportTicketRepository.findByUser(userId, 50);
    res.json({
      success: true,
      supportEmail: getSupportEmail(),
      tickets: rows.map(formatTicketForUser),
    });
  } catch (error) {
    logger.error('Get my support tickets error:', error);
    res.status(500).json({ success: false, message: 'Failed to load support tickets.' });
  }
};

exports.getMyTicketById = async (req, res) => {
  try {
    if (!isValidUuid(req.params.ticketId)) {
      return res.status(400).json({ success: false, message: 'Invalid support ticket ID.' });
    }
    const userId = req.user.id || req.user._id;
    const ticket = await supportTicketRepository.findById(req.params.ticketId);
    if (!ticket || ticket.user_id !== userId) {
      return res.status(404).json({ success: false, message: 'Support ticket not found.' });
    }
    res.json({
      success: true,
      ticket: formatTicketForUser(ticket),
    });
  } catch (error) {
    logger.error('Get my support ticket error:', error);
    res.status(500).json({ success: false, message: 'Failed to load support ticket.' });
  }
};

exports.SUPPORT_CATEGORIES = SUPPORT_CATEGORIES;
