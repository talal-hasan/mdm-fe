export interface MdField {
  key: 'name' | 'oidParent' | 'yarnGroupOids';
  label: string;
  type: 'text' | 'ref' | 'yarnGroups';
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
  /** Content and Ratio are pre-seeded, read-only — no staging workflow. */
  creatable: boolean;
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
    fields: [{ key: 'name', label: 'Value', type: 'text', required: true, placeholder: 'e.g. NE' }],
  },
  {
    key: 'count',
    label: 'Count',
    segmentName: 'Count',
    lovType: 'COUNT',
    stagingListType: 'COUNT',
    creatable: true,
    fields: [
      { key: 'oidParent', label: 'Count type', type: 'ref', ref: 'countType', required: true },
      { key: 'name', label: 'Value', type: 'text', required: true, placeholder: 'e.g. 20' },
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
