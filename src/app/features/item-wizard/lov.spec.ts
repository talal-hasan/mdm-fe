import { TestBed } from '@angular/core/testing';

import { Lov } from './lov';

describe('Lov', () => {
  let service: Lov;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(Lov);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });
});
