import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const AWS_REGION = process.env.AWS_REGION || 'ap-southeast-2';
export const S3_KYC_BUCKET = process.env.S3_KYC_BUCKET || 'bookawheel-kyc-038740786516';

const s3 = new S3Client({ region: AWS_REGION });

export async function uploadKycImageToS3(
  driverId: string,
  docType: 'selfie' | 'license' | 'rc' | 'insurance',
  buffer: Buffer,
  mimeType: string
): Promise<{ s3Uri: string; previewUrl: string }> {
  const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
  const key = `drivers/${driverId}/${docType}-${Date.now()}.${ext}`;

  await s3.send(
    new PutObjectCommand({
      Bucket: S3_KYC_BUCKET,
      Key: key,
      Body: buffer,
      ContentType: mimeType,
      ServerSideEncryption: 'AES256',
    })
  );

  const s3Uri = `s3://${S3_KYC_BUCKET}/${key}`;
  const previewUrl = await signKycUrl(s3Uri);
  return { s3Uri, previewUrl: previewUrl || s3Uri };
}

export async function signKycUrl(storedUrl: string | null | undefined): Promise<string | null> {
  if (!storedUrl) return null;
  if (!storedUrl.startsWith('s3://')) return null;
  const withoutScheme = storedUrl.slice(5);
  const slashIdx = withoutScheme.indexOf('/');
  if (slashIdx <= 0) return null;
  const bucket = withoutScheme.slice(0, slashIdx);
  if (bucket !== S3_KYC_BUCKET) return null;
  const key = withoutScheme.slice(slashIdx + 1);
  if (!key || key.includes('..')) return null;
  try {
    return await getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: key }), {
      expiresIn: 900, // 15 minutes
    });
  } catch {
    return null;
  }
}

export async function deleteKycObjectFromS3(storedUrl: string | null | undefined): Promise<boolean> {
  if (!storedUrl || !storedUrl.startsWith('s3://')) return false;
  const withoutScheme = storedUrl.slice(5);
  const slashIdx = withoutScheme.indexOf('/');
  if (slashIdx <= 0) return false;
  const bucket = withoutScheme.slice(0, slashIdx);
  if (bucket !== S3_KYC_BUCKET) return false;
  const key = withoutScheme.slice(slashIdx + 1);
  if (!key || key.includes('..')) return false;
  try {
    await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    return true;
  } catch (err) {
    console.error('[S3] Failed to delete KYC object:', key, err);
    return false;
  }
}
