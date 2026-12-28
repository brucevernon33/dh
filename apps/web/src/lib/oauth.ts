/** The parameters of OAuth 2.1 with PKCE. The OAuth server makes its own signature again. */
const NAMES = [
  'client_id',
  'redirect_uri',
  'response_type',
  'scope',
  'state',
  'resource',
  'code_challenge',
  'code_challenge_method',
];

type Values = Record<string, string | string[] | undefined>;

export function authorizeQuery(values: Values): string {
  const query = new URLSearchParams();
  for (const name of NAMES) {
    for (const value of [values[name] ?? []].flat()) query.append(name, value);
  }
  return query.toString();
}
