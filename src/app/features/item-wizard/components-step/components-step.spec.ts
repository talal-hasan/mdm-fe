import { ComponentFixture, TestBed } from '@angular/core/testing';

import { ComponentsStep } from './components-step';

describe('ComponentsStep', () => {
  let component: ComponentsStep;
  let fixture: ComponentFixture<ComponentsStep>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ComponentsStep]
    })
    .compileComponents();

    fixture = TestBed.createComponent(ComponentsStep);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
