import { ComponentFixture, TestBed } from '@angular/core/testing';

import { CompositionField } from './composition-field';

describe('CompositionField', () => {
  let component: CompositionField;
  let fixture: ComponentFixture<CompositionField>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [CompositionField]
    })
    .compileComponents();

    fixture = TestBed.createComponent(CompositionField);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
