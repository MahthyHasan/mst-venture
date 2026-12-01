import { Spinner } from '@mst/ui';

export default function Loading() {
  return (
    <div className="flex flex-1 items-center justify-center p-16">
      <Spinner label="Loading" />
    </div>
  );
}
