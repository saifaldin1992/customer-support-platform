// What the service itself writes to people, in the languages it knows. The screens have their own words (public/lang).
import ar from './ar.js';
import en from './en.js';
import ckb from './ckb.js';

const ALL = { ar, en, ckb };
export const LANGUAGES = Object.keys(ALL);
export const languageOr = (v, otherwise = 'ar') => (Object.hasOwn(ALL, v ?? '') ? v : otherwise);
// {name} in a phrase is filled from the facts. A phrase missing in a language is a mistake the tests catch.
export const phrase = (language, key, facts = {}) => ALL[languageOr(language)][key].replace(/\{(\w+)\}/g, (_, f) => facts[f] ?? '');
export const dictionaries = ALL;
