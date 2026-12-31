// A job is open to every campus when its campus list is empty, missing or null.
// `{ $size: 0 }` alone misses jobs saved without the field (older or imported jobs),
// which hid them from students' job lists and "Eligible" counts.
const openToAllCampuses = () => [
  { 'eligibility.campuses': { $size: 0 } },
  { 'eligibility.campuses': { $exists: false } },
  { 'eligibility.campuses': null }
];

// Mongo filter: jobs open to all campuses, or to any of the given campus ids.
const campusEligibilityFilter = (campusIds) => {
  const ids = (Array.isArray(campusIds) ? campusIds : [campusIds]).filter(Boolean);
  return {
    $or: [
      ...openToAllCampuses(),
      ...(ids.length ? [{ 'eligibility.campuses': { $in: ids } }] : [])
    ]
  };
};

// Same rule for houses: an empty, missing or null list means every house.
const houseEligibilityFilter = (houseName) => ({
  $or: [
    { 'eligibility.houses': { $size: 0 } },
    { 'eligibility.houses': { $exists: false } },
    { 'eligibility.houses': null },
    ...(houseName ? [{ 'eligibility.houses': houseName }] : [])
  ]
});

module.exports = { openToAllCampuses, campusEligibilityFilter, houseEligibilityFilter };
