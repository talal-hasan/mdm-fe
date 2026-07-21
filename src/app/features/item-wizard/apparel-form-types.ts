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

@Injectable({ providedIn: 'root' })
export class ApparelFormTypes {
  private readonly http = inject(HttpClient);

  async list(): Promise<FormTypeOption[]> {
    const res = await firstValueFrom(
      this.http.get<ApiUggItemTypeResponse>(`${environment.apiBaseUrl}/mdm/api/v1/core/datatex/yarn/ugg-item-types`),
    );
    return (res.data ?? []).map((i) => ({ id: i.code, label: i.description }));
  }
}
