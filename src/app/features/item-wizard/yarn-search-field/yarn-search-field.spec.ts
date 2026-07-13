import { ComponentFixture, TestBed } from '@angular/core/testing';

import { YarnSearchField } from './yarn-search-field';

describe('YarnSearchField', () => {
  let component: YarnSearchField;
  let fixture: ComponentFixture<YarnSearchField>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [YarnSearchField]
    })
    .compileComponents();

    fixture = TestBed.createComponent(YarnSearchField);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
