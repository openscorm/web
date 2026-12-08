// The plan's package ceiling as the Library pre-check reads
// it: refuse an oversized file before anyone waits through the upload to be
// refused by the server (CoursesController answers 413 with the same words).
export interface PackageLimit {
  tenantType: string;
  packageLimitMb: number;
}

export const PAID_PACKAGE_LIMIT_MB = 800;

// A PDF the server wraps into a course is capped lower than a package, at
// the same number on every plan, so the plan's package limit is the wrong
// test for it: a paid plan's 800 would let a 500 MB PDF upload in full
// only to be refused.
export const DOCUMENT_LIMIT_MB = 200;

// Null when the file fits, else the sentence the server would answer.
export function packageTooLarge(sizeBytes: number, limit: PackageLimit | undefined): string | null {
  if (!limit || !limit.packageLimitMb) return null;
  if (sizeBytes <= limit.packageLimitMb * 1024 * 1024) return null;
  const sizeMb = Math.round(sizeBytes / 1024 / 1024);
  // A Community tenant is stored as Trial but takes the paid limit, so the
  // Free wording, which sells an upgrade, needs the limit to be the Free one.
  const free =
    limit.tenantType.toLowerCase() === "trial" && limit.packageLimitMb < PAID_PACKAGE_LIMIT_MB;
  return free
    ? `This package is ${sizeMb} MB and the Free plan accepts packages up to ${limit.packageLimitMb} MB. Upgrade to Mini for packages up to ${PAID_PACKAGE_LIMIT_MB} MB, or split the course into smaller packages.`
    : `This package is ${sizeMb} MB and packages are limited to ${limit.packageLimitMb} MB. Split the course into smaller packages.`;
}

// Null when the PDF fits. No upgrade is offered, because no plan takes a
// larger PDF.
export function documentTooLarge(sizeBytes: number): string | null {
  if (sizeBytes <= DOCUMENT_LIMIT_MB * 1024 * 1024) return null;
  const sizeMb = Math.round(sizeBytes / 1024 / 1024);
  return `This PDF is ${sizeMb} MB and PDFs are limited to ${DOCUMENT_LIMIT_MB} MB on every plan.`;
}

// Where a manager met the size limit. The server records the same event
// under the same surface names when it refuses an upload itself.
export type SizeSurface = "library_upload" | "document_ingest" | "document_revision";

// The browser refuses an oversized file before any request, so without this
// the server never hears of it and a count of size refusals reads zero.
// Same properties as the server's event, plus who refused.
export function sizeRefusalProps(
  sizeBytes: number,
  tenantType: string,
  limitMb: number,
  surface: SizeSurface,
): Record<string, unknown> {
  return {
    current_tier: tenantType,
    limit_mb: limitMb,
    package_mb: Math.round((sizeBytes / 1024 / 1024) * 10) / 10,
    surface,
    refused_by: "browser",
  };
}
