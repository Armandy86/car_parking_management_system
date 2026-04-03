/** Default bay dimensions (meters) by vehicle class — used when slot row omits custom size */
const DEFAULT_SLOT_SIZE_BY_TYPE = {
  motorcycle: { length_m: 2.6, width_m: 1.05 },
  car:        { length_m: 5.2, width_m: 2.5 },
  van:        { length_m: 5.8, width_m: 2.65 },
  truck:      { length_m: 7.5, width_m: 2.85 },
};

function defaultDimensionsForSlotType(slotType) {
  return DEFAULT_SLOT_SIZE_BY_TYPE[slotType] || DEFAULT_SLOT_SIZE_BY_TYPE.car;
}

module.exports = { DEFAULT_SLOT_SIZE_BY_TYPE, defaultDimensionsForSlotType };
