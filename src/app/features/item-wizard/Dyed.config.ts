import { ComponentRow, FormSnapshot, YarnTypeConfig } from './wizard.types';

function describe(v: FormSnapshot): string {
  const parts: string[] = [];
  if (v['color']) parts.push(String(v['color']));
  if (v['shade']) parts.push(String(v['shade']));
  if (v['recipeCode']) parts.push(String(v['recipeCode']));
  return parts.join(' ').toUpperCase();
}

export const DYED_CONFIG: YarnTypeConfig = {
  id: 'DYED_YARN',
  label: 'Dyed',
  steps: [
    { id: 'selectYarn', title: 'Select Yarn' },
    { id: 'details', title: 'Details' },
    { id: 'components', title: 'Components', kind: 'components' },
  ],
  describe,
  componentTable: {
    columns: ['description'],
    maxRows: 1,
    editable: false,
  },
  fields: [
    {
      // The only way to start a Dyed item — search existing inventory
      // (formType-aware /dyed-base-items) and pick a base yarn. Selecting
      // this seeds the single locked component row AND auto-fills every
      // copyable field below, in one step. There's no "create new" or
      // "existing vs. copy" choice anymore — every Dyed item must start
      // from a real inventory item. See ItemWizard.applySourceYarn().
      key: 'sourceYarn',
      label: 'Select existing yarn',
      control: 'yarnSearch',
      step: 'selectYarn',
      required: true,
      placeholder: 'Search by description or item code…',
    },

    { key: 'color', label: 'Color', control: 'select', step: 'details', width: 'half', required: true, lov: { key: 'color', strategy: 'static' } },
    {
      key: 'colorCode',
      label: 'Color code',
      control: 'text',
      step: 'details',
      visibleWhen: () => false,
    },
    {
      key: 'shade',
      label: 'Shade',
      control: 'typeahead',
      step: 'details',
      required: true,
      placeholder: 'Type 2+ chars to search shade…',
      lov: { key: 'shade', strategy: 'searchable', dependsOn: ['colorCode'] },
    },
    { key: 'uom', label: 'UOM', control: 'select', step: 'details', width: 'half', required: true, lov: { key: 'uom', strategy: 'static' } },

    { key: 'buyer', label: 'Buyer', control: 'select', step: 'details', width: 'half', required: true, lov: { key: 'buyer', strategy: 'static' } },
    { key: 'nature', label: 'Nature', control: 'select', step: 'details', width: 'half', lov: { key: 'nature', strategy: 'static' } },
    { key: 'shadeTag', label: 'Shade tag', control: 'select', step: 'details', width: 'half', lov: { key: 'shadeTag', strategy: 'static' } },
    { key: 'specialTreatment', label: 'Special treatment', control: 'select', step: 'details', width: 'half', lov: { key: 'specialTreatment', strategy: 'static' } },
    { key: 'strength', label: 'Strength', control: 'select', step: 'details', width: 'half', lov: { key: 'strength', strategy: 'static' } },
    { key: 'claim', label: 'Claim', control: 'select', step: 'details', width: 'half', lov: { key: 'claim', strategy: 'static' } },
    { key: 'isTraceable', label: 'Is traceable', control: 'toggle', step: 'details', width: 'half' },

    { key: 'recipeType', label: 'Recipe type', control: 'select', step: 'details', width: 'half', lov: { key: 'recipeType', strategy: 'static' } },
    { key: 'recipeCode', label: 'Recipe code', control: 'recipecode', step: 'details' },

    { key: 'hsCode', label: 'HS Code', control: 'hscode', step: 'details' },
  ],
};

// NOTE: the field-copy + hidden-derivation logic for the source yarn lives in
// ItemWizard.applySourceYarn() — it reads the picked item's detail `metadata`
// (color/shade/count/countType/process/etc.) plus a few top-level fields
// (uom, isTraceable, recipeSeries). Count, count type, process, and content
// are captured into hidden companion fields (never shown — user can't change
// them once a yarn is picked) purely so the live-description preview and
// final submission have what they need; Color, Recipe code, and HS code stay
// fully independent of the source pick.

export function sourceYarnToComponent(description: string, oid: number): ComponentRow {
  return { description, oid, locked: true };
}