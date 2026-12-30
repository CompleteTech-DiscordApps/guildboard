import {existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const contractsSource = path.resolve(import.meta.dirname, '../../packages/contracts/src');

export async function resolve(specifier, context, nextResolve) {
  if (specifier === '@guildboard/contracts/element') {
    return {
      url: pathToFileURL(path.join(contractsSource, 'element.ts')).href,
      shortCircuit: true,
    };
  }

  if (context.parentURL?.startsWith(pathToFileURL(`${contractsSource}${path.sep}`).href) && specifier.endsWith('.js')) {
    const sourceUrl = new URL(specifier.replace(/\.js$/, '.ts'), context.parentURL);
    if (existsSync(fileURLToPath(sourceUrl))) {
      return {url: sourceUrl.href, shortCircuit: true};
    }
  }

  return nextResolve(specifier, context);
}
