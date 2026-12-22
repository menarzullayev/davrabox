{{- define "dvr.labels" -}}
app.kubernetes.io/part-of: davrabox
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ .Chart.Name }}-{{ .Chart.Version }}
{{- end -}}

{{- define "dvr.podSecurity" -}}
securityContext:
  runAsNonRoot: true
  seccompProfile: { type: RuntimeDefault }
{{- end -}}

{{- define "dvr.containerSecurity" -}}
securityContext:
  allowPrivilegeEscalation: false
  readOnlyRootFilesystem: true
  capabilities: { drop: ["ALL"] }
{{- end -}}

{{- define "dvr.dbHost" -}}
{{- if .Values.postgres.enabled -}}postgres{{- else -}}{{ required "api.databaseHost is required when postgres.enabled=false" .Values.api.databaseHost }}{{- end -}}
{{- end -}}

{{- /*
Keycloak theme files as ConfigMap data and as volume items, from every file under files/keycloak-theme/<dir>/ (the folder
`pnpm --filter "./packages/design-tokens" sync` writes, content-hashed css/js included, and the one docker compose bind-mounts).
Nothing is listed by hand, so the chart cannot fall behind theme.properties. ConfigMap keys cannot hold "/": a key is the
path inside <dir> with "/" spelled "__". Binary files (images) go to binaryData. Call with (list $ "login").
*/ -}}
{{- define "dvr.themeKey" -}}
{{- trimPrefix (printf "files/keycloak-theme/%s/" (index . 1)) (index . 0) | replace "/" "__" -}}
{{- end -}}

{{- define "dvr.themeData" -}}
{{- $root := index . 0 -}}{{- $dir := index . 1 -}}
data:
{{- range $path, $_ := $root.Files.Glob (printf "files/keycloak-theme/%s/**" $dir) }}
{{- if not (regexMatch "\\.(ico|png|jpe?g|gif|webp|woff2?)$" $path) }}
  {{ include "dvr.themeKey" (list $path $dir) }}: |
{{ $root.Files.Get $path | indent 4 }}
{{- end }}
{{- end }}
binaryData:
{{- range $path, $_ := $root.Files.Glob (printf "files/keycloak-theme/%s/**" $dir) }}
{{- if regexMatch "\\.(ico|png|jpe?g|gif|webp|woff2?)$" $path }}
  {{ include "dvr.themeKey" (list $path $dir) }}: {{ $root.Files.Get $path | b64enc }}
{{- end }}
{{- end }}
{{- end -}}

{{- define "dvr.themeItems" -}}
{{- $root := index . 0 -}}{{- $dir := index . 1 -}}
items:
{{- range $path, $_ := $root.Files.Glob (printf "files/keycloak-theme/%s/**" $dir) }}
  - { key: {{ include "dvr.themeKey" (list $path $dir) }}, path: {{ trimPrefix (printf "files/keycloak-theme/%s/" $dir) $path }} }
{{- end }}
{{- end -}}
