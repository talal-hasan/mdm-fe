import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { FormTypeOption } from './form-types';

interface ApiUggItemType {
  code: string;
  description: string;
}

interface ApiUggItemTypeResponse {
  code: number;
  data: ApiUggItemType[];
  message: string;
  status: string;
  timestamp: string;
}

// The item-type list is served with its own descriptions, but RSY comes
// back as "Raw Spun Yarn" — a Ring Spun Yarn is what it actually is, and
// what the business calls it. Same override mechanism form-types.ts uses
// for RAW_WHITE.
const LABEL_OVERRIDES: Record<string, string> = {
  RSY: 'Ring Spun Yarn',
};

@Injectable({ providedIn: 'root' })
export class ApparelFormTypes {
  private readonly http = inject(HttpClient);

  async list(): Promise<FormTypeOption[]> {
    const res = await firstValueFrom(
      this.http.get<ApiUggItemTypeResponse>(`${environment.apiBaseUrl}/mdm/api/v1/core/datatex/yarn/ugg-item-types`),
    );
    return (res.data ?? []).map((i) => ({ id: i.code, label: LABEL_OVERRIDES[i.code] ?? i.description }));
  }
}
