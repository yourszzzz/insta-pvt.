import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

type PrivateMediaRow = {
  id: string;
  bucket_id: string;
  storage_path: string;
};

export async function signPrivateMedia(
  supabase: SupabaseClient<Database>,
  files: PrivateMediaRow[],
  expiresIn = 3600,
): Promise<{ urls: Map<string, string>; errors: string[] }> {
  const grouped = new Map<string, PrivateMediaRow[]>();
  for (const file of files) {
    const bucketFiles = grouped.get(file.bucket_id);
    if (bucketFiles) bucketFiles.push(file);
    else grouped.set(file.bucket_id, [file]);
  }

  const urls = new Map<string, string>();
  const errors: string[] = [];
  await Promise.all([...grouped.entries()].map(async ([bucket, rows]) => {
    for (let start = 0; start < rows.length; start += 100) {
      const batch = rows.slice(start, start + 100);
      const { data, error } = await supabase.storage.from(bucket).createSignedUrls(
        batch.map((row) => row.storage_path),
        expiresIn,
      );
      if (error) {
        errors.push(error.message);
        continue;
      }
      data.forEach((result, index) => {
        if (result.signedUrl) urls.set(batch[index].id, result.signedUrl);
        else if (result.error) errors.push(result.error);
      });
    }
  }));
  return { urls, errors };
}
