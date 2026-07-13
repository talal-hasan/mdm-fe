import { ComponentFixture, TestBed } from '@angular/core/testing';

import { ItemDetailPanel } from './item-detail-panel';

describe('ItemDetailPanel', () => {
  let component: ItemDetailPanel;
  let fixture: ComponentFixture<ItemDetailPanel>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ItemDetailPanel]
    })
    .compileComponents();

    fixture = TestBed.createComponent(ItemDetailPanel);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
