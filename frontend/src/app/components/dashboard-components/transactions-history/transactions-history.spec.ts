import { ComponentFixture, TestBed } from '@angular/core/testing';

import { TransactionsHistory } from './transactions-history';

describe('TransactionsHistory', () => {
  let fixture: ComponentFixture<TransactionsHistory>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [TransactionsHistory],
    }).compileComponents();

    fixture = TestBed.createComponent(TransactionsHistory);
    fixture.detectChanges();
  });

  it('renders transactions card shell and container slot', () => {
    expect(fixture.nativeElement.textContent).toContain('Historia transakcji');
    expect(fixture.nativeElement.querySelector('.transactions-container')).not.toBeNull();
  });
});
