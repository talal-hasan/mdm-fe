import { ComponentFixture, TestBed } from '@angular/core/testing';

import { ItemWizard } from './item-wizard';

describe('ItemWizard', () => {
  let component: ItemWizard;
  let fixture: ComponentFixture<ItemWizard>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ItemWizard]
    })
    .compileComponents();

    fixture = TestBed.createComponent(ItemWizard);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
