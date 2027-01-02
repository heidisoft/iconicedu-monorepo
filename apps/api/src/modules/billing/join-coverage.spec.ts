import { planJoinCoverage, type JoinCoverageFacts } from './join-coverage';

const facts: JoinCoverageFacts = {
  lessonCredit: true,
  lessonDate: '2027-01-12',
  lessonStartAt: '2027-01-12T17:00:00.000Z',
  priceMinor: 4500,
  reservedMinor: 0,
  owed: [],
  allowanceWeeks: 1,
  overridden: false,
  familyId: 'family-1',
  currency: 'USD',
};

describe('planJoinCoverage', () => {
  it('never checks a pay-after lesson', () => {
    expect(planJoinCoverage({ ...facts, lessonCredit: false }).status).toBe(
      'not_applicable',
    );
  });

  it('lets a covered lesson in', () => {
    expect(planJoinCoverage({ ...facts, reservedMinor: 4500 })).toMatchObject({
      status: 'covered',
      amountMinor: 0,
    });
  });

  it('starts the allowance at the first uncovered lesson and shows when it ends', () => {
    expect(planJoinCoverage(facts)).toMatchObject({
      status: 'within_allowance',
      amountMinor: 4500,
      allowanceEndsOn: '2027-01-18',
    });
  });

  it('counts the allowance from the oldest lesson still owed', () => {
    const owed = [{ date: '2027-01-05', amountMinor: 4500 }];
    expect(planJoinCoverage({ ...facts, owed })).toMatchObject({
      status: 'payment_needed',
      amountMinor: 9000,
      allowanceEndsOn: '2027-01-11',
    });
  });

  it('needs payment for every uncovered lesson when the allowance is 0', () => {
    expect(planJoinCoverage({ ...facts, allowanceWeeks: 0 })).toMatchObject({
      status: 'payment_needed',
      amountMinor: 4500,
      allowanceEndsOn: null,
    });
  });

  it('asks only for the uncovered part of a partly reserved lesson', () => {
    expect(
      planJoinCoverage({ ...facts, allowanceWeeks: 0, reservedMinor: 1500 }).amountMinor,
    ).toBe(3000);
  });

  it('lets a staff override through', () => {
    expect(
      planJoinCoverage({ ...facts, allowanceWeeks: 0, overridden: true }),
    ).toMatchObject({
      status: 'covered',
      overridden: true,
    });
  });
});
