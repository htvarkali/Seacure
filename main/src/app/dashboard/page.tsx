import { DEMO_MODELS } from '@/lib/demo-config';
import DashboardPageClient from './DashboardPageClient';

interface DashboardPageProps {
  searchParams: Promise<{
    asset?: string | string[];
  }>;
}

export default async function DashboardPage({ searchParams }: DashboardPageProps) {
  const requestedAsset = (await searchParams).asset;
  const requestedAssetId = Array.isArray(requestedAsset) ? requestedAsset[0] : requestedAsset;
  const initialAssetId =
    requestedAssetId && DEMO_MODELS.some((model) => model.id === requestedAssetId)
      ? requestedAssetId
      : null;

  return (
    <DashboardPageClient
      initialAssetId={initialAssetId}
      isProductionDemo={import.meta.env.NEXT_PUBLIC_PRODUCTION_DEMO !== 'false'}
    />
  );
}
