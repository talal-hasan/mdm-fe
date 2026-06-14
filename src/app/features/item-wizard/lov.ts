import { Injectable, Signal, resource } from '@angular/core';
import { LovOption } from './wizard.types';

interface LovRequest {
  key: string;
  params: Record<string, string>;
  q: string;
}

@Injectable({ providedIn: 'root' })
export class Lov {
  /**
   * PRODUCTION: swap the mock loader for httpResource:
   *   return httpResource<LovOption[]>(() => {
   *     const k = key(); const p = params(); if (!k || p === undefined) return undefined;
   *     return { url: `${environment.apiBaseUrl}/api/lov/${k}`, params: { ...p, q: search?.() ?? '' } };
   *   });
   */
  options(
  key: Signal<string | undefined>,
  params: Signal<Record<string, string> | undefined>,
  search?: Signal<string>,
  ) {
    return resource<LovOption[], LovRequest | undefined>({
      params: (): LovRequest | undefined => {
        const k = key();
        const p = params();
        if (!k || p === undefined) return undefined;
        return { key: k, params: p, q: search?.() ?? '' };
      },
      loader: async (p) => this.fetch(p.params!),
    });
  }

  private async fetch(req: LovRequest): Promise<LovOption[]> {
    await new Promise((r) => setTimeout(r, 120));
    let opts = MOCK[req.key] ?? [];
    if (req.key === 'shade' && req.params['finish']) {
      opts = opts.filter((o) => o.meta?.['finish'] === req.params['finish']);
    }
    if (req.q) {
      const q = req.q.toLowerCase();
      opts = opts.filter((o) => o.label.toLowerCase().includes(q));
    }
    return opts;
  }
}

const opt = (label: string, value = label, meta?: Record<string, unknown>): LovOption => ({ value, label, meta });

const MOCK: Record<string, LovOption[]> = {
  group: [opt('Elastomeric yarns'), opt('Filament yarn'), opt('Spun yarns')],
  finish: [opt('Rawwhite', 'RAWWHITE'), opt('Marl', 'MARL'), opt('Melange', 'MELANGE'), opt('Dyed', 'DYED')],
  count: ['10', '12', '16', '20', '24', '30', '40'].map((c) => opt(c)),
  countType: [opt('NE'), opt('NM'), opt('Denier', 'DENIER'), opt('Tex', 'TEX'), opt('DN')],
  process: [opt('CDD'), opt('CD'), opt('OE'), opt('Ring', 'RING')],
  color: [opt('White', 'WHITE'), opt('Black', 'BLACK'), opt('Grey', 'GREY'), opt('Red', 'RED'), opt('Natural', 'NATURAL')],
  shade: [
    opt('White rgnn217 neppy melange 11 1621', 'SH-1621', { finish: 'RAWWHITE' }),
    opt('Grey glisten 16 4874', 'SH-4874', { finish: 'MELANGE' }),
    opt('Red hot light 20 4070', 'SH-4070', { finish: 'DYED' }),
    opt('Indigo wash 09 3322', 'SH-3322', { finish: 'DYED' }),
  ],
  content: [opt('100% cotton'), opt('Polyester'), opt('1/100" lurex metallic dyeable nylon'), opt('Viscose')],
  rawMaterial: [
    opt('Cotton (carded)'),
    opt('Cotton (combed)'),
    opt('Polyester (recycled)'),
    opt('Viscose'),
    opt('Modal'),
    opt('Nylon'),
    opt('Spandex'),
  ],
  source: [opt('Local', 'LOCAL'), opt('Import', 'IMPORT')],
  uom: [opt('Bag', 'BAG'), opt('Kg', 'KG'), opt('Cone', 'CONE'), opt('Lbs', 'LBS')],
  shadeTag: [opt('Eco', 'ECO'), opt('Premium', 'PREMIUM'), opt('Standard', 'STANDARD')],
  specialTreatment: [opt('Mercerized'), opt('Gassed'), opt('Waxed')],
  strength: [opt('10%'), opt('20%'), opt('30%')],
  buyer: [opt('Naeem ud Din'), opt('Ali Raza'), opt('Sara Khan')],
  claim: [opt('GRS'), opt('GOTS'), opt('OEKO-TEX')],
  nature: [opt('Cotton'), opt('Synthetic'), opt('Blend')],
};