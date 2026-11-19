import { ContentComponentLovType } from '../item-wizard/content-master';

export interface MdField {
  key: 'name' | 'oidParent' | 'yarnGroupOids' | 'formTypes' | 'lovCode' | 'description';
  label: string;
  type: 'text' | 'ref' | 'yarnGroups' | 'formTypes';
  placeholder?: string;
  required: boolean;
  ref?: string; // entity key this references, for type 'ref'
}

export interface MdEntity {
  key: string;
  label: string;
  /** Must match a segmentName from GET /staging-lovs/segments exactly. Oracle only. */
  segmentName?: string;
  /** `type` param for GET /core/lovs — used for view-only entities, and to
   *  display already-APPROVED entries for creatable ones. Oracle only. */
  lovType?: string;
  /** `segmentNo` query param for GET /staging-lovs (list) — despite the
   *  param's name, the API wants the literal type string here (COUNT,
   *  COUNTTYPE, PROCESS, COLOR, SHADE), not the numeric segment number.
   *  The numeric segmentNo from /staging-lovs/segments is only used when
   *  CREATING/UPDATING an entry, never for listing. Undefined for the two
   *  non-creatable entities, which never hit this endpoint. Oracle only. */
  stagingListType?: string;
  /** Datatex UGG code (e.g. HCL, YCS) — set instead of segmentName/lovType/
   *  stagingListType for Datatex-flavored entities. Both "confirmed" and
   *  "staging" views come from the same /datatex/staging-lovs endpoint,
   *  filtered by stage (APPROVED vs everything else) — Datatex has no
   *  separate /core/lovs-style browse endpoint the way Oracle does. */
  uggCode?: string;
  /** CERTIFICATE or BRAND — set instead of segmentName/lovType/
   *  stagingListType for the two content-component LOVs. These live on
   *  /core/content-component-lovs rather than /core/staging-lovs: the type
   *  is a query param, the workflow endpoints take the row oid as a query
   *  param too, and a row is identified by a code plus a description rather
   *  than by a name. Oracle only. */
  componentLovType?: ContentComponentLovType;
  /** Set for the Fiber entity, which lives on /core/content-master/fibers.
   *  Same staging flow as the component LOVs, different endpoint — and
   *  unlike them it takes the row oid in the path. Oracle only. */
  contentFiber?: boolean;
  /** Content and Ratio are pre-seeded, read-only — no staging workflow. */
  creatable: boolean;
  /** Listed in Staging, but no new entries can be added from MDM -- rows
   *  already in staging can still be edited and moved through review. */
  addDisabled?: boolean;
  fields: MdField[];
}

export const MASTER_DATA: MdEntity[] = [
  {
    key: 'countType',
    label: 'Count Type',
    segmentName: 'Count Type',
    lovType: 'CountType', // NOTE: exact casing required by /core/lovs — not 'COUNTTYPE'
    stagingListType: 'COUNTTYPE', // but /staging-lovs (list) wants plain uppercase
    creatable: true,
    fields: [
      { key: 'name', label: 'Value', type: 'text', required: true, placeholder: 'e.g. NE' },
      { key: 'yarnGroupOids', label: 'Yarn groups', type: 'yarnGroups', required: false },
      { key: 'formTypes', label: 'Forms', type: 'formTypes', required: false },
    ],
  },
  {
    key: 'count',
    label: 'Count',
    segmentName: 'Count',
    lovType: 'COUNT',
    stagingListType: 'COUNT',
    creatable: true,
    // No Count Type field — a Count entry doesn't need one to be created.
    // submitAdd() already omits oidParent from the payload when unset, so
    // dropping the field here has no payload-side effect beyond that.
    fields: [
      { key: 'name', label: 'Value', type: 'text', required: true, placeholder: 'e.g. 20' },
      { key: 'yarnGroupOids', label: 'Yarn groups', type: 'yarnGroups', required: false },
      { key: 'formTypes', label: 'Forms', type: 'formTypes', required: false },
    ],
  },
  {
    key: 'process',
    label: 'Process',
    segmentName: 'Process',
    lovType: 'PROCESS',
    stagingListType: 'PROCESS',
    creatable: true,
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true, placeholder: 'e.g. CDD' },
      { key: 'yarnGroupOids', label: 'Yarn groups', type: 'yarnGroups', required: false },
    ],
  },
  {
    key: 'color',
    label: 'Color',
    segmentName: 'Color',
    lovType: 'COLOR',
    stagingListType: 'COLOR',
    creatable: true,
    // Oracle users can't create Colors (business rule); new colors come
    // from Oracle itself via Sync from Oracle.
    addDisabled: true,
    fields: [{ key: 'name', label: 'Name', type: 'text', required: true, placeholder: 'e.g. Navy' }],
  },
  {
    key: 'shade',
    label: 'Shade',
    segmentName: 'Shade',
    lovType: 'SHADE',
    stagingListType: 'SHADE',
    creatable: true,
    fields: [
      { key: 'oidParent', label: 'Color', type: 'ref', ref: 'color', required: true },
      { key: 'name', label: 'Shade name', type: 'text', required: true, placeholder: 'e.g. Navy 4874' },
    ],
  },
  {
    key: 'content',
    label: 'Content',
    segmentName: 'Content',
    lovType: 'CONTENT',
    creatable: false,
    fields: [],
  },
  {
    key: 'ratio',
    label: 'Ratio',
    segmentName: 'Ratio',
    lovType: 'RATIO',
    creatable: false,
    fields: [],
  },
  {
    key: 'fiber',
    label: 'Fiber',
    contentFiber: true,
    creatable: true,
    fields: [{ key: 'name', label: 'Fiber name', type: 'text', required: true, placeholder: 'e.g. POLYESTER' }],
  },
  {
    key: 'certificate',
    label: 'Certificate',
    componentLovType: 'CERTIFICATE',
    creatable: true,
    fields: [
      { key: 'lovCode', label: 'Code', type: 'text', required: true, placeholder: 'e.g. GRS' },
      { key: 'description', label: 'Description', type: 'text', required: false, placeholder: 'e.g. Global Recycled Standard' },
    ],
  },
  {
    key: 'brand',
    label: 'Brand',
    componentLovType: 'BRAND',
    creatable: true,
    fields: [
      { key: 'lovCode', label: 'Code', type: 'text', required: true, placeholder: 'e.g. LYCRA' },
      { key: 'description', label: 'Description', type: 'text', required: false, placeholder: 'e.g. LYCRA brand elastane' },
    ],
  },
];

export function entityByKey(key: string): MdEntity | undefined {
  return MASTER_DATA.find((e) => e.key === key);
}

// ── Datatex Apparel — UGG-based entities ──────────────────────────────────
// Simpler than Oracle's: no parent-ref, no yarn-group links, just a
// UGG-scoped description. All entities are creatable — Datatex has no
// pre-seeded read-only equivalent of Oracle's Content/Ratio.
// Plant and Yarn System aren't open for user-submitted new values — Plant
// is a single fixed value, Yarn System is managed elsewhere. Every other
// UGG code is creatable.
const NOT_CREATABLE_UGG_CODES = new Set(['PLANT', 'YARNSYS']);

export function datatexEntity(uggCode: string, label: string): MdEntity {
  return {
    key: uggCode.toLowerCase(),
    label,
    uggCode,
    creatable: !NOT_CREATABLE_UGG_CODES.has(uggCode.toUpperCase()),
    fields: [{ key: 'name', label: 'Description', type: 'text', required: true, placeholder: `e.g. New ${label.toLowerCase()} value` }],
  };
}
