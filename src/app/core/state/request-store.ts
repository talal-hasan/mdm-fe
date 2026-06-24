import { Injectable, computed, signal } from '@angular/core';

export type RequestStatus = 'Pending' | 'Approved' | 'Rejected';

export interface ItemRequest {
  id: string;
  description: string;
  type: string;
  segment: string;
  organization: string;
  status: RequestStatus;
  similarity: number | null;
  submittedAt: string;
  payload: Record<string, unknown>;
}

@Injectable({ providedIn: 'root' })
export class RequestStore {
  private readonly _requests = signal<ItemRequest[]>([]);
  readonly requests = this._requests.asReadonly();
  readonly count = computed(() => this._requests().length);

  add(input: Omit<ItemRequest, 'id' | 'status' | 'similarity' | 'submittedAt'>): ItemRequest {
    const req: ItemRequest = {
      ...input,
      id: `REQ-${Date.now()}`,
      status: 'Pending',
      similarity: null,
      submittedAt: new Date().toISOString(),
    };
    this._requests.update((r) => [req, ...r]);
    return req;
  }
}