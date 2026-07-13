import { ComponentFixture, TestBed } from '@angular/core/testing';

import { RecipeCodeField } from './recipe-code-field';

describe('RecipeCodeField', () => {
  let component: RecipeCodeField;
  let fixture: ComponentFixture<RecipeCodeField>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [RecipeCodeField]
    })
    .compileComponents();

    fixture = TestBed.createComponent(RecipeCodeField);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
