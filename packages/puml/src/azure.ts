import { azureFolders } from "./azure-services.ts";

/** Azure diagrams are written as calls, `AzureFunction(resize, "Resize", "Node")`, with ordinary arrows between them. */

export interface AzureService {
  /** The word in the code, such as `AzureSqlDatabase`. */
  name: string;
  folder: string;
  /** The same for people, such as `SQL Database`. */
  label: string;
}

const spelling: Record<string, string> = { Sql: "SQL", Db: "DB", Availabilty: "Availability", PowerBI: "Power BI", And: "and", For: "for" };
const words =
  /MySQL|MedTech|PostgreSQL|MariaDB|DevOps|DevTest|DDoS|IoT|HDInsight|NetApp|SignalR|BizTalk|PowerBI|StorSimple|DataBricks|Databricks|FHIR|DICOM|Gen1|B2C|[A-Z]+(?![a-z])|[A-Z][a-z]+|\d+/g;
const labelOf = (name: string) =>
  (name.replace(/^(?:Azure?)+(?=[A-Z])/, "").match(words) ?? [name]).map((word) => spelling[word] ?? word).join(" ");

export const azureServices: AzureService[] = Object.entries(azureFolders).flatMap(([folder, names]) =>
  names.trim().split(/\s+/).map((name) => ({ name, folder, label: labelOf(name) })),
);
const byName = new Map(azureServices.map((service) => [service.name, service]));
export const isAzureCall = (word: string) => byName.has(word);
export const azureService = (name: string): AzureService => byName.get(name)!;

const isMade = /^(?:Microsoft|Power|Health|Med|DICOM|FHIR|App)/;
/** What a service is called when nothing around it says that it is from Azure. */
export const fullName = ({ name, label }: AzureService) => (label === "Azure" || isMade.test(name) ? label : `Azure ${label}`);

const site = String.raw`https:\/\/raw\.githubusercontent\.com\/(?:plantuml-stdlib|RicardoNiepel)\/Azure-PlantUML\/\S*?\bdist`;
const direct = new RegExp(String.raw`^(\s*!include)(?:url)?\s+${site}\/(\S+?)\.puml[ \t]*$`, "gim");
const shortcut = new RegExp(String.raw`^\s*!define\s+(\w+)\s+${site}\/?[ \t]*$`, "im");

/** The library's own web address, also when it is given a short name first. The same files are shipped here. */
export function useShippedAzure(source: string): string {
  const name = shortcut.exec(source)?.[1];
  const named = name ? source.replace(new RegExp(String.raw`^(\s*!include)(?:url)?\s+${name}\/(\S+?)\.puml[ \t]*$`, "gim"), "$1 <azure/$2>") : source;
  return named.replace(direct, "$1 <azure/$2>");
}

const includesIn = (source: string) =>
  [...useShippedAzure(source).matchAll(/^\s*!include\w*\s+<azure\/([^>]+)>/gim)].map((found) => found[1]!.toLowerCase().replace(/\.puml$/, ""));
export const includesAzure = (source: string) => includesIn(source).length > 0;

/** The lines a sheet still lacks before it can use this icon. */
export function missingIncludes(source: string, { name, folder }: AzureService): string[] {
  const has = includesIn(source);
  if (has.includes("all")) return [];
  const missing = [];
  if (!has.some((file) => file === "azurecommon" || file === "azureraw")) missing.push("!include <azure/AzureCommon>");
  if (!has.some((file) => file === `${folder}/${name}`.toLowerCase() || file === `${folder}/all`.toLowerCase())) {
    missing.push(`!include <azure/${folder}/${name}>`);
  }
  return missing;
}
