import { FormSnapshot, YarnTypeConfig } from './wizard.types';

function describe(v: FormSnapshot): string {
  const parts: string[] = [];
  if (v['process']) parts.push(String(v['process']));
  if (v['finish']) parts.push(String(v['finish']));
  return parts.join(' ').toUpperCase();
}

export const COVERING_CONFIG: YarnTypeConfig = {
  id: 'COVERED',
  label: 'Yarn Covering',
  // Details first, Components second — reversed from the original
  // Components-first order (see git history for that rationale) per a
  // later, explicit ask to match the other yarn-type forms' step order.
  steps: [
    { id: 'details', title: 'Details' },
    { id: 'components', title: 'Components', kind: 'components' },
  ],
  describe,
  componentTable: {
    columns: ['itemCode', 'description', 'ratio', 'isOuterYarn'],
    maxRows: Infinity,
    editable: true,
    // No innerYarnKey: Covering now uses the same single unified table as
    // Twisting/Doubling (see components-step.ts — everything branches on
    // this key being set) rather than a separate inner-yarn picker plus an
    // outer-yarns table underneath it.
  },
  fields: [
    // Restricted to the three Covering process codes — Process's LOV is
    // already formType-scoped server-side (wizard-store.ts lovParams(),
    // formType: 'COVERED'), but the backend list isn't narrowed to just
    // these three, so this client-side allowValues does it.
    { key: 'process', label: 'Process', control: 'select', step: 'details', width: 'half', required: true, lov: { key: 'process', strategy: 'static' }, allowValues: ['ACV', 'DCV', 'SCV'] },
    { key: 'uom', label: 'UOM', control: 'select', step: 'details', width: 'half', required: true, lov: { key: 'uom', strategy: 'static' }, defaultValue: 'KG' },

    { key: 'buyer', label: 'Buyer', control: 'select', step: 'details', width: 'half', required: true, lov: { key: 'buyer', strategy: 'static' } },
    { key: 'nature', label: 'Nature', control: 'select', step: 'details', width: 'half', required: true, lov: { key: 'nature', strategy: 'static' }, defaultValue: 'ELASTOMERIC YARNS' },
    { key: 'shadeTag', label: 'Shade tag', control: 'select', step: 'details', width: 'half', required: true, lov: { key: 'shadeTag', strategy: 'static' } },
    { key: 'specialTreatment', label: 'Special treatment', control: 'select', step: 'details', width: 'half', lov: { key: 'specialTreatment', strategy: 'static' } },
    { key: 'strength', label: 'Strength', control: 'select', step: 'details', width: 'half', lov: { key: 'strength', strategy: 'static' } },
    { key: 'claim', label: 'Claim', control: 'select', step: 'details', width: 'half', lov: { key: 'claim', strategy: 'static' } },
    { key: 'tpiDraft', label: 'TPI/Draft', control: 'text', step: 'details', width: 'half', placeholder: 'e.g. 5-6' },

    { key: 'finish', label: 'Finish', control: 'radio', step: 'details', required: true, lov: { key: 'finish', strategy: 'static' }, excludeValues: ['MELANGE'] },
    { key: 'isTraceable', label: 'Is traceable', control: 'toggle', step: 'details', width: 'half' },

    // Source is always Local on this form. The business asked for it to be
    // set rather than chosen ("auto-update Source as LC"), so it is derived
    // and locked rather than offered. Hidden because there is no decision
    // to present -- it still reaches both the preview and the create call
    // through effective(), which is what puts LC in the generated
    // description and the ERP payload.
    //
    // 'Local' is the InventoryItemOpenRequest.yarnSource enum member; LC is
    // the business's name for the same thing.
    {
      key: 'source',
      label: 'Source',
      control: 'text',
      step: 'details',
      visibleWhen: () => false,
      derive: () => ({ value: 'Local', lock: true }),
    },

    // No HS Code on this form -- per business request, removed entirely
    // for Covering (a later, explicit ask to drop it rather than the
    // earlier UAT point above, which only repositioned it).
  ],
};