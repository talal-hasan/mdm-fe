import { ComponentFixture, TestBed } from '@angular/core/testing';

import { HsCodeField } from './hs-code-field';

describe('HsCodeField', () => {
  let component: HsCodeField;
  let fixture: ComponentFixture<HsCodeField>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [HsCodeField]
    })
    .compileComponents();

    fixture = TestBed.createComponent(HsCodeField);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
