// Shared option lists.
export const CLASS_LEVELS = [
  'Class 6', 'Class 7', 'Class 8', 'Class 9', 'Class 10', 'Class 11', 'Class 12',
  'Class 12 pass / Dropper', 'NEET aspirant', 'JEE aspirant', 'B.Sc. Nursing', 'GNM', 'ANM', 'Other',
].map((v) => ({ value: v, label: v }));

export const CLASS_STATUSES = ['scheduled', 'live', 'completed', 'cancelled'];
export const BATCH_STATUSES = ['planned', 'active', 'completed'];
export const ENQUIRY_STATUSES = ['new', 'contacted', 'converted', 'closed'];
export const ENQUIRY_TYPES = ['demo', 'contact', 'free_session'];
export const ENQUIRY_TYPE_LABELS = { demo: 'Demo request', contact: 'Contact', free_session: 'Free session' };
