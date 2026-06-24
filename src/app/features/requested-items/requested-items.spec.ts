import { ComponentFixture, TestBed } from '@angular/core/testing';

import { RequestedItem } from './requested-item';

describe('RequestedItem', () => {
  let component: RequestedItem;
  let fixture: ComponentFixture<RequestedItem>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [RequestedItem]
    })
    .compileComponents();

    fixture = TestBed.createComponent(RequestedItem);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
