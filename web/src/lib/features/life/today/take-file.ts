import type { BookFile } from '../../../life/domain/types';
import type { Planner } from '../../../life/planner.svelte';
import { formatOf } from '../../../life/reading/format';
import { factsOf } from '../../../life/reading/open';

export interface NewFile {
  file: BookFile;
  title: string;
  author: string;
  pages: number;
  cover?: string;
}

export async function takeFile(planner: Planner, file: File): Promise<NewFile> {
  const type = await formatOf(file);
  const { title, author, pages, cover } = await factsOf(file, type, file.name);
  // A cover that is no picture after all leaves the drawn one.
  const picture = cover && (await planner.photos.add(cover).catch(() => null));
  const id = await planner.files.add(file, type);
  return { file: { id, type, size: file.size, name: file.name }, title, author, pages, ...(picture && { cover: picture.id }) };
}
