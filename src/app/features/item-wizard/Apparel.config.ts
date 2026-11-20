import { FieldDef, FormSnapshot, YarnTypeConfig } from './wizard.types';

function describe(v: FormSnapshot): string {
  const parts: string[] = [];
  for (const key of ['yarnCountFilament', 'yarnCount', 'countType', 'sourceBlendCertf']) {
    if (v[key]) parts.push(String(v[key]));
  }
  for (const r of (v['content'] as { ratio: number; label: string }[] | undefined) ?? []) {
    parts.push(`${r.ratio}% ${r.label}`);
  }
  return parts.join(' ').toUpperCase();
}

// UOM fields — appended to every Apparel type per spec ("2 fields which need
// to be added in all forms are Primary UOM and Secondary UOM"). Reuses the
// existing live `uom` LOV (same endpoint Hosiery uses).
//
// Primary UOM is KG on every Datatex form, so it starts there -- a default,
// not a lock. Secondary UOM is optional on DSY/FIL/SPX; RSY and MLY are
// always packed in bags, so their secondary UOM is fixed to BAG.
const PRIMARY_UOM_FIELD: FieldDef = {
  key: 'uom', label: 'Primary UOM', control: 'select', step: 'attributes', width: 'half', required: true,
  lov: { key: 'uom', strategy: 'static' }, defaultValue: 'KG',
};

const UOM_FIELDS: FieldDef[] = [
  PRIMARY_UOM_FIELD,
  { key: 'uomSecondary', label: 'Secondary UOM', control: 'select', step: 'attributes', width: 'half', lov: { key: 'uom', strategy: 'static' } },
];

const UOM_FIELDS_BAG: FieldDef[] = [
  PRIMARY_UOM_FIELD,
  {
    key: 'uomSecondary', label: 'Secondary UOM', control: 'select', step: 'attributes', width: 'half', required: true,
    lov: { key: 'uom', strategy: 'static' },
    derive: () => ({ value: 'BAG', lock: true }),
  },
];

// Specialized Info + Additional Info — shown as their own step after
// attributes, before composition. Everything here is optional except HS
// code's own internal rule (required only when source is IMPORT — not
// applicable to Apparel today, so effectively always optional).
// Yarn System (YARNSYS) and Plant (PLANT) both come from the UGG-keyed
// lookups/search endpoint. Plant defaults to K01 (the single plant in
// practice) but, unlike a `derive` lock, stays a normal editable select.
const ADDITIONAL_FIELDS: FieldDef[] = [
  { key: 'yarnSystem', label: 'Yarn System', control: 'select', step: 'additional', width: 'half', lov: { key: 'YARNSYS', strategy: 'searchable' } },
  { key: 'specYarnCount', label: 'Yarn Count', control: 'text', step: 'additional', width: 'half' },
  { key: 'numberOfPly', label: 'Number of Ply', control: 'text', step: 'additional', width: 'half' },
  // The PLANT lookup stores each row's DESCRIPTION as the field value
  // (code is the oid), so the default has to be the description too --
  // 'K01' is the lookupCode and matched no option, which is why Plant kept
  // coming up blank.
  { key: 'plant', label: 'Plant', control: 'select', step: 'additional', width: 'half', lov: { key: 'PLANT', strategy: 'searchable' }, defaultValue: 'Knitting' },
  // Standard Production Batch is not asked for -- it is always 1, sent by
  // buildApparelRequestBody.
  // browseOnly: the Datatex catalog, scoped to the item type. The field
  // still auto-selects a code on entry and allows manual entry when the
  // catalog has nothing that fits -- see HsCodeField.
  { key: 'hsCode', label: 'HS Code', control: 'hscode', step: 'additional', browseOnly: true },
];

// Additional Description (RAW WHITE / ...), from
// /item-types/additional-description-info; sent as additionalDescriptionInfoOid.
// Ring Spun Yarn only (added in RSY_CONFIG, above Yarn System). Starts on
// RAW WHITE; the user can pick another value.
const ADDITIONAL_DESCRIPTION_FIELD: FieldDef = {
  key: 'additionalInfo', label: 'Additional Description', control: 'select', step: 'additional', width: 'half',
  lov: { key: 'ADDINFO', strategy: 'static' }, defaultValue: 'RAW WHITE',
};

// DSY is dyed from an existing RSY or FIL yarn, and carries that yarn's HS
// code: copied in when the source yarn is picked, read-only afterward (or
// typed in by hand when the source yarn has none).
const ADDITIONAL_FIELDS_DSY: FieldDef[] = ADDITIONAL_FIELDS.map((f) =>
  f.key === 'hsCode' ? { ...f, browseOnly: false, lockedValue: true } : f,
);

// Content/composition — same mechanics as Hosiery's Content field (up to 5
// rows, ratio split), but the options come from the same UGG-keyed
// lookups/search endpoint as every other Apparel attribute (uggCode COMP),
// not the Hosiery /fibers endpoint.
// Optional: a yarn copied from an existing item may carry no composition
// rows at all, and there is nothing for the user to fix in that case. An
// empty table is simply not sent.
//
// Only relevant when Content (above) reuses an existing BCP: that BCP
// already carries its own approved breakdown, so this is where the item's
// own composition/ratio is declared against it. Building a brand-new
// content breakdown makes this table redundant -- the rows being entered
// there already are the composition -- so it stays hidden, and its
// payload is dropped to match (see buildApparelRequestBody), whenever
// Content mode is "new" (the default before a choice is made).
const CONTENT_FIELD: FieldDef = {
  key: 'content',
  label: 'Composition',
  control: 'composition',
  step: 'composition',
  allowCreate: true,
  // Also hidden once the picked BCP's components carry their own
  // composition oids -- those are sent as compositions[] directly (see
  // buildApparelRequestBody), so a second hand-filled list would only
  // disagree with them.
  visibleWhen: (v) =>
    v['contentBreakdownMode'] === 'existing' &&
    !((v['contentBreakdown'] as { compositionOid?: number }[] | undefined) ?? []).some((r) => r.compositionOid != null),
  lov: { key: 'COMP', strategy: 'searchable' },
};

// Structured content breakdown, above the composition table on the same
// step. "Use existing" is the Blend Composition % lookup that used to sit
// on Attributes -- a BCP already carries a stored breakdown, so reusing one
// is exactly the "existing content" case, and it submits as bcpOid.
// "Create new" builds the breakdown row by row and submits it as
// contentComponents[], which the backend turns into a new BCP.
//
// Certificate, Brand and Content (fiber) are the same shared catalogs the
// Oracle forms use -- ContentComponentSelectionDto is one DTO across both
// ERPs, so its fiberOid is a core fiber oid either way.
const CONTENT_BREAKDOWN_FIELD: FieldDef = {
  key: 'contentBreakdown',
  label: 'Content',
  control: 'contentMaster',
  step: 'composition',
  existingSource: 'bcp',
  lov: { key: 'content', strategy: 'searchable' },
};

// First step on every Apparel form except DSY: either start a brand-new
// item, or pick an existing yarn and have every field it can answer for
// filled in, leaving the user to change only what differs. The user makes
// the choice explicitly -- the step needs one or the other.
const SOURCE_YARN_FIELD: FieldDef = {
  key: 'sourceYarn',
  label: 'Start from',
  control: 'yarnSearch',
  step: 'source',
  searchSource: 'apparel',
  startNewOption: true,
  placeholder: 'Search by description…',
};

// DSY is always made from an existing Ring Spun (RSY) or Filament (FIL)
// yarn, so there is no "start new" here -- the source yarn is required and
// the picker only offers those two types.
const DSY_SOURCE_YARN_FIELD: FieldDef = {
  key: 'sourceYarn',
  label: 'Source yarn (Ring Spun or Filament)',
  control: 'yarnSearch',
  step: 'source',
  searchSource: 'apparel',
  required: true,
  searchItemTypes: ['RSY', 'FIL'],
  placeholder: 'Search RSY / FIL yarns by description…',
};

const STEPS = [
  { id: 'source', title: 'Start from' },
  { id: 'composition', title: 'Composition' },
  { id: 'attributes', title: 'Attributes' },
  { id: 'additional', title: 'Additional Info' },
];

// DSY — Spun Yarn. Colour for Spun (SCL) is the one case where multiple
// colors are allowed — everywhere else color is single-select.
const DSY_CONFIG: YarnTypeConfig = {
  id: 'DSY',
  label: 'Spun Yarn',
  steps: STEPS,
  describe,
  fields: [
    { key: 'yarnCount', label: 'Yarn Count', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'YCS', strategy: 'static' } },
    { key: 'countType', label: 'Count Type', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'YCT', strategy: 'static' } },
    { key: 'sourceBlendCertf', label: 'Source Blend & Certf', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'BLC', strategy: 'static' } },
    { key: 'spinningMethod', label: 'Spinning Method', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'SPM', strategy: 'static' } },
    { key: 'spinningProcess', label: 'Spinning Process', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'SPP', strategy: 'static' } },
    { key: 'specialtyType', label: 'Specialty Type', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'SPS', strategy: 'static' } },
    { key: 'colorSpun', label: 'Colour for Spun', control: 'multiselect', step: 'attributes', width: 'half', required: true, lov: { key: 'SCL', strategy: 'searchable' } },
    ...UOM_FIELDS,
    ...ADDITIONAL_FIELDS_DSY,
    DSY_SOURCE_YARN_FIELD,
    CONTENT_BREAKDOWN_FIELD,
    CONTENT_FIELD,
  ],
};

// FIL — Filament Yarn. Colour for Filament (FCL) takes several colors,
// same as DSY's Colour for Spun -- the create/update API's colorOids is a
// list for every type.
const FIL_CONFIG: YarnTypeConfig = {
  id: 'FIL',
  label: 'Filament Yarn',
  steps: STEPS,
  describe,
  fields: [
    { key: 'yarnCountFilament', label: 'Yarn ct & Filaments', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'YCF', strategy: 'static' } },
    { key: 'countType', label: 'Count Type', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'YCT', strategy: 'static' } },
    { key: 'sourceBlendCertf', label: 'Source Blend & Certf', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'BLC', strategy: 'static' } },
    { key: 'luster', label: 'Luster', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'LUS', strategy: 'static' } },
    { key: 'specialtyFilaments', label: 'Speciality Filaments', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'SPF', strategy: 'static' } },
    { key: 'colorFilament', label: 'Colour for Filament', control: 'multiselect', step: 'attributes', width: 'half', required: true, lov: { key: 'FCL', strategy: 'searchable' } },
    ...UOM_FIELDS,
    ...ADDITIONAL_FIELDS,
    SOURCE_YARN_FIELD,
    CONTENT_BREAKDOWN_FIELD,
    CONTENT_FIELD,
  ],
};

// MLY — Melange Yarn. Colour for Heather (HCL) is primary/required here,
// unlike the secondary/optional color field on every other type.
const MLY_CONFIG: YarnTypeConfig = {
  id: 'MLY',
  label: 'Melange Yarn',
  steps: STEPS,
  describe,
  fields: [
    { key: 'yarnCount', label: 'Yarn Count', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'YCS', strategy: 'static' } },
    { key: 'countType', label: 'Count Type', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'YCT', strategy: 'static' } },
    { key: 'sourceBlendCertf', label: 'Source Blend & Certf', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'BLC', strategy: 'static' } },
    { key: 'spinningMethod', label: 'Spinning Method', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'SPM', strategy: 'static' } },
    { key: 'spinningProcess', label: 'Spinning Process', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'SPP', strategy: 'static' } },
    { key: 'yarnSource', label: 'Yarn Source', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'YRC', strategy: 'static' } },
    { key: 'specialtyTypeSpun', label: 'Speciality Type Spun', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'SPS', strategy: 'static' } },
    { key: 'colorHeather', label: 'Colour for Heather', control: 'typeahead', step: 'attributes', width: 'half', required: true, lov: { key: 'HCL', strategy: 'searchable' } },
    ...UOM_FIELDS_BAG,
    ...ADDITIONAL_FIELDS,
    SOURCE_YARN_FIELD,
    CONTENT_BREAKDOWN_FIELD,
    CONTENT_FIELD,
  ],
};

// RSY — Ring Spun Yarn. No color field per the mapping sheet.
const RSY_CONFIG: YarnTypeConfig = {
  id: 'RSY',
  label: 'Ring Spun Yarn',
  steps: STEPS,
  describe,
  fields: [
    { key: 'yarnCount', label: 'Yarn Count', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'YCS', strategy: 'static' } },
    { key: 'countType', label: 'Count Type', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'YCT', strategy: 'static' } },
    { key: 'sourceBlendCertf', label: 'Source Blend & Certf', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'BLC', strategy: 'static' } },
    { key: 'spinningMethod', label: 'Spinning Method', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'SPM', strategy: 'static' } },
    { key: 'spinningProcess', label: 'Spinning Process', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'SPP', strategy: 'static' } },
    { key: 'yarnSource', label: 'Yarn Source', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'YRC', strategy: 'static' } },
    { key: 'specialtyTypeSpun', label: 'Speciality Type Spun', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'SPS', strategy: 'static' } },
    ...UOM_FIELDS_BAG,
    ADDITIONAL_DESCRIPTION_FIELD,
    ...ADDITIONAL_FIELDS,
    SOURCE_YARN_FIELD,
    CONTENT_BREAKDOWN_FIELD,
    CONTENT_FIELD,
  ],
};

// SPX — Elastane / Spandex
const SPX_CONFIG: YarnTypeConfig = {
  id: 'SPX',
  label: 'Elastane / Spandex',
  steps: STEPS,
  describe,
  fields: [
    { key: 'yarnCountFilament', label: 'Yarn ct & Filaments', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'YCF', strategy: 'static' } },
    { key: 'countType', label: 'Count Type', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'YCT', strategy: 'static' } },
    { key: 'sourceBlendCertf', label: 'Source Blend & Certf', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'BLC', strategy: 'static' } },
    { key: 'specialtyElastane', label: 'Speciality Elastane', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'SPE', strategy: 'static' } },
    { key: 'colorElastane', label: 'Colour for Elastane', control: 'typeahead', step: 'attributes', width: 'half', required: true, lov: { key: 'ECL', strategy: 'searchable' } },
    ...UOM_FIELDS,
    ...ADDITIONAL_FIELDS,
    SOURCE_YARN_FIELD,
    CONTENT_BREAKDOWN_FIELD,
    CONTENT_FIELD,
  ],
};

const APPAREL_CONFIG_REGISTRY: Record<string, YarnTypeConfig> = {
  DSY: DSY_CONFIG,
  FIL: FIL_CONFIG,
  MLY: MLY_CONFIG,
  RSY: RSY_CONFIG,
  SPX: SPX_CONFIG,
};

/** getApparelConfig falls back to DSY for an unknown id; this is for the
 *  callers that must not (editing an existing item). */
export function hasApparelConfig(typeId: string): boolean {
  return typeId in APPAREL_CONFIG_REGISTRY;
}

export function getApparelConfig(typeId: string): YarnTypeConfig {
  return APPAREL_CONFIG_REGISTRY[typeId] ?? DSY_CONFIG;
}

// Item types where multiple colors are selectable — everywhere else color
// is single-select. DSY (Colour for Spun) and FIL (Colour for Filament).
export const MULTI_COLOR_TYPES = new Set(['DSY', 'FIL']);
