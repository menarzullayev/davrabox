# 0001. Docker Compose is the deployment; Kubernetes artefacts are frozen

Status: Accepted, 2026-12-20. Amended 2026-12-25: the frozen Kubernetes files (`deploy/argocd`, `deploy/terraform` and the Helm
chart) are deleted; git history keeps them. Only `deploy/helm/davrabox/files/keycloak-theme` stays: Compose mounts the sign-in pages
from there.

## Context
The original plan described a Kubernetes-based production deployment: a Helm chart, Terraform for infrastructure and ArgoCD for
GitOps delivery. The Helm chart, Terraform and ArgoCD manifests were validated on a local cluster and a dry run, but no
environment is operated with them. The staging environment and the production bundle run from the Docker Compose bundle in
`deploy/prod`.

## Decision
- The Docker Compose bundle in `deploy/prod` is the single supported deployment.
- `deploy/helm`, `deploy/terraform` and `deploy/argocd` are frozen. They are not production-ready.
- They will be brought to parity with the Compose bundle when an on-premise customer needs Kubernetes.

## Consequences
- Service changes must be delivered through the Compose bundle. The frozen artefacts may drift behind it; that is accepted.
- No new features are added to the frozen artefacts, and they are not part of the release checks.
- Kubernetes parity work becomes a planned item only when a customer requires it.
- `docs/HELD.md` lists ArgoCD as frozen, not as a pending task.
