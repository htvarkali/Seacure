import { DEMO_MODELS } from '@/lib/demo-config';
import SimulationPageClient from './SimulationPageClient';

interface SimulationPageProps {
  searchParams: Promise<{
    asset?: string | string[];
  }>;
}

export default async function SimulationPage({ searchParams }: SimulationPageProps) {
  const requestedAsset = (await searchParams).asset;
  const requestedAssetId = Array.isArray(requestedAsset) ? requestedAsset[0] : requestedAsset;
  const assetId =
    requestedAssetId && DEMO_MODELS.some((model) => model.id === requestedAssetId)
      ? requestedAssetId
      : 'demo-2';

  return <SimulationPageClient assetId={assetId} />;
}
