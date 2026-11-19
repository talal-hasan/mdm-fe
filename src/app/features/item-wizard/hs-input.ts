import { ItemDetail } from '../inventory/inventory.types';
import { ComponentRow, CompositionRow, FormSnapshot, toCompositionRows } from './wizard.types';

/**
 * The rule engine's own variables, resolved for the current form.
 *
 * POST /core/hs-codes/match takes six raw fields now (yarnGroup,
 * itemDescription, content, composition, count, processingMethod) and
 * derives everything else itself server-side — the chief content, the
 * cotton ratio band, numeric count, ply, filament, fibre-content index.
 * A field left undefined here is one the rule engine simply has nothing to
 * derive from, so getting these six right is what matters.
 *
 * Only Ecru asks for group / count / process / content directly, so only
 * Ecru's own form values ever fill this in full:
 *
 *   Ecru               group, count, process, content   -> full payload
 *   Dyed               none of them on the form         -> itemDescription only
 *   Twisting/Covering  process only                     -> itemDescription only
 *
 * On those forms the yarn is defined by what it is *made of*, not by fields
 * typed into Details — so the values have to come off the components. This
 * resolver fetches each component's detail record and rebuilds the same
 * variables from it.
 */
export interface HsYarnInput {
  yarnGroup?: string;
  /** Raw ply expression as selected/stored ("20/1", "148/36/1") — sent
   *  through unparsed, the same string the count LOV shows. The backend
   *  derives the numeric count, ply and filament from it itself now. */
  count?: string;
  processingMethod?: string;
  /** Fibre rows, majority first, ratios summing to 100. */
  rows: CompositionRow[];
}

const str = (v: unknown): string | undefined => (v != null && String(v).trim() !== '' ? String(v).trim() : undefined);

/**
 * Reads the ply count off the *last* segment of a ply expression -- "10/1"
 * -> 1, "10/2" -> 2, "148/36/1" -> 1 (the leading number, 148, is the count
 * itself; the segments in between are ply/repetition with no variable of
 * their own). Used for the /inventory-items/open create payload only --
 * hs-codes/match takes the raw count string and derives filament itself.
 *
 * That trailing digit is what the business calls "filament": 1 is a
 * single-ply yarn, 2 is doubled. Only those two values are defined, so
 * anything else (3-ply, a malformed value, no value at all) is left
 * unmapped rather than guessed at.
 */
export function parseFilament(v: unknown): 'SINGLE' | 'DOUBLE' | undefined {
  if (v == null || v === '') return undefined;
  const segments = String(v).trim().split('/');
  const last = segments[segments.length - 1]?.trim();
  if (last === '1') return 'SINGLE';
  if (last === '2') return 'DOUBLE';
  return undefined;
}

/**
 * Splits an item's stored content/ratio pair into fibre rows.
 *
 * These two metadata fields are the exact strings the match endpoint wants
 * back in `content` and `cottonContentRatio` — "POLYESTER/SPANDEX" paired
 * with "85:15" — so they round-trip without interpretation. Ratios may also
 * arrive comma-separated.
 *
 * A ratio list that does not line up with the fibre list is not trusted:
 * pairing them off positionally when one side is short would attach a
 * percentage to the wrong fibre, which is worse than not knowing. In that
 * case the fibres split the 100 evenly, which is exactly right for the
 * common single-fibre item ("POLYESTER" with no ratio at all).
 */
export function parseContentMeta(content: unknown, ratio: unknown): CompositionRow[] {
  const labels = String(content ?? '')
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!labels.length) return [];

  const parts = String(ratio ?? '')
    .split(/[:,]/)
    .map((s) => Number(s.trim()))
    .filter((n) => !Number.isNaN(n) && n > 0);

  const ratios = parts.length === labels.length ? parts : labels.map(() => 100 / labels.length);
  return labels.map((label, i) => ({ value: label, label, ratio: ratios[i] }));
}

/**
 * Turns the component table into the fibre rows the rule engine reads.
 *
 * One row per component, carrying that component's own ratio — so what the
 * request says is what the Components step shows. Two components at 70 and
 * 30 send two entries at 70 and 30, and nothing else.
 *
 * Deliberately *not* a weighted blend of each component's fibres. That
 * produces a mathematically truer composition but a different number of
 * entries with different percentages from the ones on screen, which is not
 * what the rule engine is being asked about: on a covered yarn,
 * content/cottonContentRatio of "POLYESTER/SPANDEX" and "85:15" is the
 * outer wrap and the spandex core, not a fibre analysis of the two.
 *
 * A component that is itself a blend contributes its chief fibre — one
 * component, one content name, since the fibre list is joined on '/' and a
 * blend's own name would break the pairing with the ratio list.
 */
export function componentRows(parts: { ratio: number; rows: CompositionRow[]; fallback: string }[]): CompositionRow[] {
  // A single component *is* the item — a dyed yarn is its source yarn, in
  // the same proportions — so its composition passes through verbatim
  // rather than collapsing to one name at 100%.
  if (parts.length === 1 && parts[0].rows.length) return parts[0].rows;

  const out: CompositionRow[] = [];
  for (const part of parts) {
    if (!(part.ratio > 0)) continue;
    const chief = [...part.rows].sort((a, b) => b.ratio - a.ratio)[0];
    const label = chief?.label ?? part.fallback;
    if (!label) continue;
    out.push({ value: label, label, ratio: part.ratio, code: chief?.code });
  }
  return out;
}

/**
 * Builds the full rule-engine input for the current form.
 *
 * Anything the user actually chose wins; the components only fill gaps.
 * Details fetch in parallel and failures are swallowed one at a time — a
 * component whose record cannot be read contributes nothing rather than
 * failing the whole Apply.
 */
export async function resolveHsInput(
  eff: FormSnapshot,
  components: ComponentRow[],
  fetchDetail: (oid: number) => Promise<ItemDetail | null>,
): Promise<HsYarnInput> {
  const ownRows = toCompositionRows(eff['content']);

  const resolved: HsYarnInput = {
    yarnGroup: str(eff['group']),
    count: str(eff['count']),
    processingMethod: str(eff['process']),
    rows: ownRows,
  };

  const withOid = components.filter((c) => typeof c.oid === 'number');
  const complete = ownRows.length > 0 && resolved.yarnGroup && resolved.count != null && resolved.processingMethod;
  if (!withOid.length || complete) return resolved;

  const details = await Promise.all(
    withOid.map(async (c) => {
      try {
        return { row: c, detail: await fetchDetail(c.oid!) };
      } catch {
        return { row: c, detail: null };
      }
    }),
  );

  const loaded = details.filter((d): d is { row: ComponentRow; detail: ItemDetail } => d.detail != null);
  if (!loaded.length) return resolved;

  // Where a single component has to speak for the whole item — group, count,
  // processing method — the largest one does. On a covered yarn that is the
  // outer wrap rather than the spandex core, which is the one that
  // characterises the finished yarn.
  const dominant = [...loaded].sort((a, b) => (b.row.ratio ?? 0) - (a.row.ratio ?? 0))[0];
  const dm = dominant.detail.metadata ?? {};

  resolved.yarnGroup ??= str(dm['group']) ?? str(dominant.detail.yarnGroup);
  resolved.count ??= str(dm['count']);
  resolved.processingMethod ??= str(dm['process']);

  if (!resolved.rows.length) {
    resolved.rows = componentRows(
      loaded.map(({ row, detail }) => ({
        // A single-component form (Dyed) carries no ratio column at all —
        // that one component is 100% of the item.
        ratio: row.ratio ?? (loaded.length === 1 ? 100 : 0),
        rows: parseContentMeta(detail.metadata?.['content'], detail.metadata?.['ratio']),
        fallback: row.description,
      })),
    );
  }

  return resolved;
}
