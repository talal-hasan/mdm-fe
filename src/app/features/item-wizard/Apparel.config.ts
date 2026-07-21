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
// 2 fields which need to be added in all forms are Primary UOM and
// Secondary UOM"). Reuses the existing live `uom` LOV (same endpoint
// Hosiery uses).
const UOM_FIELDS: FieldDef[] = [
  { key: 'uom', label: 'Primary UOM', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'uom', strategy: 'static' } },
  { key: 'uomSecondary', label: 'Secondary UOM', control: 'select', step: 'attributes', width: 'half', lov: { key: 'uom', strategy: 'static' } },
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
  { key: 'plant', label: 'Plant', control: 'select', step: 'additional', width: 'half', lov: { key: 'PLANT', strategy: 'searchable' }, defaultValue: 'K01' },
  { key: 'standardProductionBatch', label: 'Standard Production Batch', control: 'text', step: 'additional', width: 'half' },
  { key: 'hsCode', label: 'HS Code', control: 'hscode', step: 'additional', browseOnly: true },
];

// Content/composition — same mechanics as Hosiery's Content field (up to 5
// rows, ratio split), but the options come from the same UGG-keyed
// lookups/search endpoint as every other Apparel attribute (uggCode COMP),
// not the Hosiery /fibers endpoint.
const CONTENT_FIELD: FieldDef = {
  key: 'content',
  label: 'Content',
  control: 'composition',
  step: 'composition',
  required: true,
  allowCreate: true,
  lov: { key: 'COMP', strategy: 'searchable' },
};

const STEPS = [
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
    { key: 'blendComposition', label: 'Blend Composition %', control: 'typeahead', step: 'attributes', width: 'half', required: true, lov: { key: 'BCP', strategy: 'searchable' } },
    { key: 'spinningMethod', label: 'Spinning Method', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'SPM', strategy: 'static' } },
    { key: 'spinningProcess', label: 'Spinning Process', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'SPP', strategy: 'static' } },
    { key: 'specialtyType', label: 'Specialty Type', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'SPS', strategy: 'static' } },
    { key: 'colorSpun', label: 'Colour for Spun', control: 'multiselect', step: 'attributes', width: 'half', lov: { key: 'SCL', strategy: 'searchable' } },
    ...UOM_FIELDS,
    ...ADDITIONAL_FIELDS,
    CONTENT_FIELD,
  ],
};

// FIL — Filament Yarn
const FIL_CONFIG: YarnTypeConfig = {
  id: 'FIL',
  label: 'Filament Yarn',
  steps: STEPS,
  describe,
  fields: [
    { key: 'yarnCountFilament', label: 'Yarn ct & Filaments', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'YCF', strategy: 'static' } },
    { key: 'countType', label: 'Count Type', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'YCT', strategy: 'static' } },
    { key: 'sourceBlendCertf', label: 'Source Blend & Certf', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'BLC', strategy: 'static' } },
    { key: 'blendComposition', label: 'Blend Composition %', control: 'typeahead', step: 'attributes', width: 'half', required: true, lov: { key: 'BCP', strategy: 'searchable' } },
    { key: 'luster', label: 'Luster', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'LUS', strategy: 'static' } },
    { key: 'specialtyFilaments', label: 'Speciality Filaments', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'SPF', strategy: 'static' } },
    { key: 'colorFilament', label: 'Colour for Filament', control: 'typeahead', step: 'attributes', width: 'half', lov: { key: 'FCL', strategy: 'searchable' } },
    ...UOM_FIELDS,
    ...ADDITIONAL_FIELDS,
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
    { key: 'blendComposition', label: 'Blend Composition %', control: 'typeahead', step: 'attributes', width: 'half', required: true, lov: { key: 'BCP', strategy: 'searchable' } },
    { key: 'spinningMethod', label: 'Spinning Method', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'SPM', strategy: 'static' } },
    { key: 'spinningProcess', label: 'Spinning Process', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'SPP', strategy: 'static' } },
    { key: 'yarnSource', label: 'Yarn Source', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'YRC', strategy: 'static' } },
    { key: 'specialtyTypeSpun', label: 'Speciality Type Spun', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'SPS', strategy: 'static' } },
    { key: 'colorHeather', label: 'Colour for Heather', control: 'typeahead', step: 'attributes', width: 'half', required: true, lov: { key: 'HCL', strategy: 'searchable' } },
    ...UOM_FIELDS,
    ...ADDITIONAL_FIELDS,
    CONTENT_FIELD,
  ],
};

// RSY — Regular Spun Yarn. No color field per the mapping sheet.
const RSY_CONFIG: YarnTypeConfig = {
  id: 'RSY',
  label: 'Regular Spun Yarn',
  steps: STEPS,
  describe,
  fields: [
    { key: 'yarnCount', label: 'Yarn Count', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'YCS', strategy: 'static' } },
    { key: 'countType', label: 'Count Type', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'YCT', strategy: 'static' } },
    { key: 'sourceBlendCertf', label: 'Source Blend & Certf', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'BLC', strategy: 'static' } },
    { key: 'blendComposition', label: 'Blend Composition %', control: 'typeahead', step: 'attributes', width: 'half', required: true, lov: { key: 'BCP', strategy: 'searchable' } },
    { key: 'spinningMethod', label: 'Spinning Method', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'SPM', strategy: 'static' } },
    { key: 'spinningProcess', label: 'Spinning Process', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'SPP', strategy: 'static' } },
    { key: 'yarnSource', label: 'Yarn Source', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'YRC', strategy: 'static' } },
    { key: 'specialtyTypeSpun', label: 'Speciality Type Spun', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'SPS', strategy: 'static' } },
    ...UOM_FIELDS,
    ...ADDITIONAL_FIELDS,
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
    { key: 'blendComposition', label: 'Blend Composition %', control: 'typeahead', step: 'attributes', width: 'half', required: true, lov: { key: 'BCP', strategy: 'searchable' } },
    { key: 'specialtyElastane', label: 'Speciality Elastane', control: 'select', step: 'attributes', width: 'half', required: true, lov: { key: 'SPE', strategy: 'static' } },
    { key: 'colorElastane', label: 'Colour for Elastane', control: 'typeahead', step: 'attributes', width: 'half', lov: { key: 'ECL', strategy: 'searchable' } },
    ...UOM_FIELDS,
    ...ADDITIONAL_FIELDS,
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

export function getApparelConfig(typeId: string): YarnTypeConfig {
  return APPAREL_CONFIG_REGISTRY[typeId] ?? DSY_CONFIG;
}

// Item types where multiple colors are selectable — everywhere else color
// is single-select. Currently just DSY (Colour for Spun).
export const MULTI_COLOR_TYPES = new Set(['DSY']);
