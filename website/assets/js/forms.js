/**
 * Enquiry forms (demo booking, contact, free-session seat reservation).
 * Markup: <form data-enquiry-form data-type="demo|contact|free_session" [data-class-id="12"] novalidate> with fields
 * name, phone, email, course_interest, message. Each field has an error element
 * with id "<input id>-error" referenced via aria-describedby.
 */
import { createEnquiry } from './api.js';

const PHONE_RE = /^[6-9]\d{9}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Accepts "98765 43210", "+91 98765-43210", "098765..." and returns 10 digits or the raw digits. */
export function normalisePhone(value) {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return digits;
}

function validate(values) {
  const errors = {};
  const name = values.name.trim();
  if (!name) errors.name = 'Please enter your name.';
  else if (name.length < 2) errors.name = 'Name looks too short.';
  else if (name.length > 100) errors.name = 'Please keep the name under 100 characters.';

  if (!values.phone) errors.phone = 'Please enter your mobile number.';
  else if (!PHONE_RE.test(normalisePhone(values.phone))) errors.phone = 'Enter a valid 10-digit Indian mobile number (starts with 6–9).';

  if (values.email && !EMAIL_RE.test(values.email.trim())) errors.email = 'Please enter a valid email address, or leave it blank.';
  if (values.message && values.message.length > 1000) errors.message = 'Please keep the message under 1000 characters.';
  if (values.requireMessage && !values.message.trim()) errors.message = 'Please tell us how we can help.';
  return errors;
}

function fieldEl(form, name) {
  return form.elements.namedItem(name);
}

function setFieldError(form, name, message) {
  const input = fieldEl(form, name);
  if (!input || !input.id) return;
  const errEl = form.querySelector(`#${input.id}-error`);
  if (message) input.setAttribute('aria-invalid', 'true');
  else input.removeAttribute('aria-invalid');
  if (errEl) errEl.textContent = message || '';
}

function clearErrors(form) {
  [...form.elements].forEach((input) => { if (input.name) setFieldError(form, input.name, ''); });
}

const FIELD_LABELS = { name: 'Name', phone: 'Mobile number', email: 'Email', course_interest: 'Course', message: 'Message', class_id: 'Session' };

function showStatus(form, kind, html) {
  const box = form.querySelector('[data-form-status]');
  if (!box) return;
  box.className = `alert alert--${kind}`;
  box.innerHTML = html;
  box.hidden = false;
  box.focus();
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Pre-select course interest from ?course= in the URL (used by "Book demo" links on course pages). */
function prefillCourse(form) {
  const wanted = new URLSearchParams(window.location.search).get('course');
  setCourseInterest(form, wanted || form.dataset.course);
}

/** Select (or add) a course-interest option on a form. Exported for the course detail page. */
export function setCourseInterest(form, preset) {
  const select = fieldEl(form, 'course_interest');
  if (!select || !preset) return;
  preset = String(preset).slice(0, 120);
  if (select.tagName === 'SELECT') {
    const match = [...select.options].find((o) => o.value.toLowerCase() === preset.toLowerCase());
    if (match) select.value = match.value;
    else {
      const opt = new Option(preset, preset, true, true);
      select.add(opt, 1);
    }
  } else {
    select.value = preset;
  }
}

const SUCCESS = {
  demo: (n) => `<div><strong>Thank you, ${n}!</strong> Your free demo request has been received. Our team will call you on your mobile number to fix a convenient demo slot.</div>`,
  contact: (n) => `<div><strong>Thank you, ${n}!</strong> Your message has been received. Our team will get back to you soon.</div>`,
  free_session: (n) => `<div><strong>Seat request received, ${n}!</strong> Our team will confirm your seat by phone and share the joining details before the session starts.</div>`,
};

export function bindForm(form) {
  if (form.dataset.bound === 'true') return;
  form.dataset.bound = 'true';
  const type = ['contact', 'free_session'].includes(form.dataset.type) ? form.dataset.type : 'demo';
  const button = form.querySelector('button[type="submit"]');
  const buttonLabel = button ? button.innerHTML : '';
  prefillCourse(form);

  // Clear a field's error as soon as the user edits it.
  form.addEventListener('input', (e) => {
    if (e.target.name && e.target.getAttribute('aria-invalid') === 'true') setFieldError(form, e.target.name, '');
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (form.dataset.busy === 'true') return;

    const get = (n) => (fieldEl(form, n) ? fieldEl(form, n).value : '');
    const values = {
      name: get('name'),
      phone: get('phone'),
      email: get('email'),
      course_interest: get('course_interest'),
      message: get('message'),
      requireMessage: type === 'contact' && !!fieldEl(form, 'message')?.required,
    };

    clearErrors(form);
    const box = form.querySelector('[data-form-status]');
    if (box) { box.hidden = true; box.textContent = ''; }

    const errors = validate(values);
    const keys = Object.keys(errors);
    if (keys.length) {
      keys.forEach((k) => setFieldError(form, k, errors[k]));
      showStatus(form, 'error', `Please fix ${keys.length === 1 ? 'the highlighted field' : `the ${keys.length} highlighted fields`} and try again.`);
      const first = fieldEl(form, keys[0]);
      if (first) first.focus();
      return;
    }

    const body = { name: values.name.trim(), phone: normalisePhone(values.phone), type };
    if (values.email.trim()) body.email = values.email.trim();
    if (values.course_interest.trim()) body.course_interest = values.course_interest.trim();
    if (values.message.trim()) body.message = values.message.trim();
    const classId = Number(form.dataset.classId);
    if (type === 'free_session' && Number.isInteger(classId) && classId > 0) body.class_id = classId;

    form.dataset.busy = 'true';
    form.setAttribute('aria-busy', 'true');
    if (button) {
      button.disabled = true;
      button.innerHTML = '<span class="spinner" aria-hidden="true"></span> Sending…';
    }

    try {
      await createEnquiry(body);
      form.reset();
      const first = escapeHtml(body.name.split(' ')[0]);
      showStatus(form, 'success', SUCCESS[type](first));
    } catch (err) {
      // Show server-side validation messages next to the matching field.
      const unmatched = [];
      let firstInvalid = null;
      if (err.code === 'VALIDATION_ERROR' && Array.isArray(err.details)) {
        err.details.forEach((d) => {
          const field = d && String(d.field || d.path || d.param || '').split('.')[0];
          const msgText = (d && d.message) || 'Please check this field.';
          const input = field && fieldEl(form, field);
          if (input && input.id) {
            setFieldError(form, field, msgText);
            if (!firstInvalid) firstInvalid = input;
          } else {
            unmatched.push(field ? `${FIELD_LABELS[field] || field}: ${msgText}` : msgText);
          }
        });
      }
      let msg;
      if (err.code === 'RATE_LIMITED') msg = 'You have sent several requests in a short time. Please wait a few minutes and try again.';
      else if (err.code === 'OVERLOADED' || err.status === 503) msg = 'We are seeing very high traffic right now. Your request was not sent — please try again in a minute.';
      else if (firstInvalid && !unmatched.length) msg = 'Please correct the highlighted field and try again.';
      else if (unmatched.length) msg = unmatched.join(' ');
      else msg = err.message || 'Something went wrong. Please try again.';
      showStatus(form, 'error', `<div><strong>We couldn't send your request.</strong> ${escapeHtml(msg)}</div>`);
      if (firstInvalid) firstInvalid.focus();
    } finally {
      form.dataset.busy = 'false';
      form.removeAttribute('aria-busy');
      if (button) {
        button.disabled = false;
        button.innerHTML = buttonLabel;
      }
    }
  });
}

export function initForms() {
  document.querySelectorAll('form[data-enquiry-form]').forEach(bindForm);
}
