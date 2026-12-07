const crypto = require('crypto');

const DOC_TYPES = ['voter_id', 'driving_licence', 'aadhaar_masked'];

// Checks the number the worker typed and returns only what we are allowed to keep.
// aadhaar_masked: the worker types ONLY the last 4 digits (we never ask for a full Aadhaar number).
function prepareId(docType, rawNumber) {
  const n = String(typeof rawNumber === 'string' ? rawNumber : '').toUpperCase().replace(/[\s-]/g, '');
  if (!DOC_TYPES.includes(docType)) return { error: 'Choose the type of ID.' };
  if (docType === 'aadhaar_masked') {
    if (!/^\d{4}$/.test(n)) return { error: 'For Aadhaar enter only the last 4 digits.' };
    return { last4: n, hash: null };
  }
  if (docType === 'voter_id' && !/^[A-Z]{3}\d{7}$/.test(n)) return { error: 'Voter ID looks like ABC1234567.' };
  if (docType === 'driving_licence' && !/^[A-Z]{2}\d{11,13}$/.test(n)) return { error: 'Enter the driving licence number without spaces, for example KA2920110012345.' };
  const pepper = process.env.ID_HASH_SECRET || process.env.JWT_SECRET;
  return { last4: n.slice(-4), hash: crypto.createHmac('sha256', pepper).update(docType + ':' + n).digest('hex') };
}

module.exports = { DOC_TYPES, prepareId };
