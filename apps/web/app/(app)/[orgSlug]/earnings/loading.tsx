import { EarningsFrame } from './earnings-frame';
import { EarningsSkeleton } from './earnings-skeleton';

export default function Loading() {
  return (
    <EarningsFrame>
      <EarningsSkeleton />
    </EarningsFrame>
  );
}
