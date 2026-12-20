// Escape a user-typed value so it matches literally inside a RegExp / $regex
// (e.g. "c++" or "(intern" would otherwise throw and turn a search into a 500).
const escapeRegex = (value) => String(value ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

module.exports = { escapeRegex };
