import { NextResponse } from 'next/server';

const SKETCHFAB_API_KEY = process.env.SKETCHFAB_API_KEY;

export async function GET() {
  console.log('🔍 Debug endpoint called');

  if (!SKETCHFAB_API_KEY) {
    return NextResponse.json(
      {
        status: 'error',
        message: 'Sketchfab API key is not configured',
      },
      { status: 503 }
    );
  }

  // Test a simple API call to verify the key works
  try {
    const testUrl = 'https://api.sketchfab.com/v3/me';
    console.log('📡 Testing API call to:', testUrl);

    const response = await fetch(testUrl, {
      headers: {
        'Authorization': `Token ${SKETCHFAB_API_KEY}`,
        'Content-Type': 'application/json',
      },
    });

    console.log('📊 Test response status:', response.status);

    if (response.ok) {
      console.log('✅ Sketchfab API key is valid');
      return NextResponse.json({
        status: 'success',
        message: 'Sketchfab API key is configured and valid',
      });
    } else {
      console.error('❌ Sketchfab API key test failed with status:', response.status);
      return NextResponse.json({
        status: 'error',
        error: `API key test failed: ${response.status}`,
        message: 'Sketchfab API key may be invalid or expired',
      }, { status: response.status });
    }
  } catch (error) {
    console.error('❌ Debug endpoint error:', error);
    return NextResponse.json({
      status: 'error',
      apiKeyPresent: !!SKETCHFAB_API_KEY,
      apiKeyLength: SKETCHFAB_API_KEY?.length || 0,
      error: error instanceof Error ? error.message : 'Unknown error',
      message: 'Failed to test API key'
    });
  }
}
