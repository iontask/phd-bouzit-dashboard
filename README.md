# Suivi de thèse — Crédit scoring explicable & apprentissage fédéré (TPME Maroc)

Tableau de bord web **minimaliste, responsive et sans dépendance externe**, généré automatiquement depuis le classeur Excel de suivi doctoral via **GitHub Actions** et hébergé sur **GitHub Pages**.

- **Tableau de bord en ligne** : https://iontask.github.io/phd-bouzit-dashboard/
- **Synthèse texte auto-générée** : [STATUS.md](STATUS.md)
- **Source unique de vérité** : [`data/Ph.d_Bouzit_CreditScoringTPME.xlsx`](data/Ph.d_Bouzit_CreditScoringTPME.xlsx)

## Mettre à jour le tableau de bord (3 étapes)

1. Modifiez le classeur [`data/Ph.d_Bouzit_CreditScoringTPME.xlsx`](data/Ph.d_Bouzit_CreditScoringTPME.xlsx) (statuts, `%`, dates révisées, soumissions, réunions, risques).
2. Poussez la nouvelle version sur `main` (ou remplacez le fichier via **Add file → Upload files** sur GitHub).
3. **GitHub Actions** valide le classeur (`validate_excel.py`), recalcule tous les KPI (`build_dashboard_data.py`) et redéploie le site automatiquement en ~30 secondes.

Un déclenchement automatique **quotidien (07:00 UTC)** actualise également les compteurs de retards et d'échéances imminentes sans aucune action manuelle.

## Corrections automatiques apportées par le pipeline

- **KPI scindés par responsable** : sélecteur instantané *Global / Doctorante / Encadrant*.
- **Réconciliation post-thèse (`E7`, M38)** : colonne *Post-thèse* dédiée pour aligner le tableau semestriel et le pipeline (`7` articles Doctorante, `7` Encadrant).
- **Garde-fou PI (Loi 17-97 / R10)** : le validateur CI bloque le déploiement si un brevet a une date de dépôt prévue `>=` à la **date effective de soumission** (réelle si renseignée, sinon prévue) de l'article lié.
- **Alertes d'hygiène** : remonte les filtres Excel actifs masquant des lignes, les incohérences Statut/`%`, et la ligne d'exemple fictive dans `Réunions`.

## Développement local

```bash
pip install openpyxl
python scripts/validate_excel.py
python scripts/build_dashboard_data.py --as-of 2026-12-30
```

Ouvrez ensuite `site/index.html` directement dans un navigateur (repli automatique sur `site/data.js`).
