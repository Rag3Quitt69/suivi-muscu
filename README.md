# Carnet Muscu

Application web (fonctionne sur iPhone, Android et ordinateur) pour suivre :

- **les séances** : programme par journées, plus de 200 exercices et machines classés par muscle, recherche, séries kg × reps, minuteur de repos ;
- **la progression** : 1RM estimé par exercice, records, poids de corps, séances par semaine ;
- **les charges à viser** : à chaque séance, l'appli propose la charge et les reps suivantes (double progression : quand toutes les séries atteignent le haut de la fourchette, elle ajoute du poids ; deux séances ratées de suite, elle allège d'environ 10 %) ;
- **les calories et les macros** : tu écris tes plats en langage courant (« 2 œufs, 200g riz, kebab frites, une tartiflette ») et l'appli calcule les kcal, les protéines, les glucides et les lipides du plat entier, puis compare le total à ta dépense du jour. Pas besoin de connaître la composition de chaque ingrédient : plus de 100 plats complets sont déjà intégrés (lasagnes, couscous, poke bowl, burger, tacos…) ;
- **une pesée par semaine** : le jour de ton choix (lundi par défaut), un rappel s'affiche jusqu'à ce que tu aies noté ton poids ;
- **un coach de prise de masse propre** : il suit la tendance de ton poids sur 3 semaines et te dit d'ajouter ou de retirer 150 kcal si tu prends trop vite ou trop lentement.

Toutes les données restent **sur ton téléphone** (stockage du navigateur). Rien n'est envoyé sur Internet. Pense à faire **Réglages ⚙︎ → Exporter** de temps en temps pour garder une sauvegarde.

---

## 1. Mettre l'appli en ligne avec GitHub Pages

1. Sur github.com, clique sur **New repository** et nomme-le `suivi-muscu`. Il doit être **Public**, comme pour les cartes DSCG.
2. Sur la page du dépôt, clique sur **uploading an existing file**, puis glisse **tous les fichiers** de ce dossier : `index.html`, `app.js`, `data.js`, `style.css`, `sw.js`, `manifest.json`, `icon.svg`, `icon-180.png`, `icon-192.png`, `icon-512.png` et `README.md`. Clique ensuite sur **Commit changes**.
3. Va dans **Settings → Pages**. Choisis Source : **Deploy from a branch**, puis Branch : **main** et dossier **/ (root)**, et clique sur **Save**.
4. Au bout d'une minute, l'appli est disponible à l'adresse `https://<ton-pseudo>.github.io/suivi-muscu/`.

Le dépôt est public, mais il ne contient que le code. Tes séances, ton poids et tes repas restent sur ton téléphone.

## 2. L'installer sur l'iPhone

Ouvre l'adresse dans **Safari**, puis touche **Partager → Sur l'écran d'accueil**. Une fois chargée, l'appli marche aussi sans réseau à la salle.

> ⚠️ Sur iPhone, l'appli de l'écran d'accueil et Safari ont **chacun leur propre stockage**. Utilise toujours la même entrée (celle de l'écran d'accueil, par exemple). Pour la synchro Santé, sers-toi alors du bouton **Importer Santé** (voir ci-dessous).

## 3. Envoyer tes données Santé (Raccourci iPhone)

Une page web ne peut pas lire directement l'app Santé. C'est donc un **Raccourci** qui lui transmet chaque soir ta dépense réelle (énergie active et énergie au repos), tes pas et ton poids. L'objectif calorique se cale alors sur ce que tu as vraiment dépensé, et plus seulement sur une formule.

Dans l'app **Raccourcis**, touche **+** et nomme le raccourci « Santé → Muscu ». Ajoute ensuite ces actions :

1. **Rechercher des échantillons de santé** : Type *Énergie active*, Date de début *est aujourd'hui*.
   Puis **Calculer des statistiques** : *Somme*. Puis **Arrondir le nombre**. Puis **Définir la variable** `Actif`.
2. Même chose avec *Énergie au repos*, à enregistrer dans la variable `Repos`.
3. Même chose avec *Nombre de pas*, à enregistrer dans la variable `Pas`.
4. *(facultatif)* **Rechercher des échantillons de santé** : Type *Poids*, trier par *Date de début*, *Le plus récent d'abord*, Limite *1*. À enregistrer dans la variable `Poids`.
5. **Texte** :
   `https://<ton-pseudo>.github.io/suivi-muscu/?actif=[Actif]&repos=[Repos]&pas=[Pas]&poids=[Poids]`
   (insère les variables à la place des crochets).
6. **Copier dans le presse-papiers** (le texte), puis **Ouvrir les URL** (le texte).

Pour que ça se fasse tout seul : onglet **Automatisation → + → Heure de la journée → 21:30 → Exécuter immédiatement**, puis choisis le raccourci.

- Si tu utilises l'appli **dans Safari**, le lien suffit : les données arrivent directement.
- Si tu utilises l'appli **depuis l'écran d'accueil**, ouvre-la puis touche **Repas → Importer Santé**. L'appli lit le texte que le raccourci a copié.

Dans **Réglages ⚙︎**, coche « Je porte une Apple Watch… » si ta montre enregistre tes séances. Sinon, l'appli ajoute elle-même les calories de la séance à ta dépense.

## 4. Comment l'appli calcule

| Élément | Calcul |
|---|---|
| Métabolisme de base | Mifflin-St Jeor : 10 × poids + 6,25 × taille − 5 × âge + 5 (homme) |
| Dépense du jour | énergie au repos + énergie active (Santé). Sans données Santé : métabolisme × activité + séances |
| Calories d'une séance | MET 5 × poids × durée (musculation) et MET 7,5 pour le cardio |
| Objectif « prise de muscle propre » | dépense + 250 kcal, plus l'ajustement du coach |
| Macros | protéines 1,8 g/kg, lipides environ 0,9 g/kg, glucides = le reste des calories |
| Rythme de prise visé | ≈ 0,05 à 0,19 kg par semaine pour 76 kg. Au-delà, l'excédent part surtout en gras |
| 1RM estimé | Epley : charge × (1 + reps / 30) |

Les calories et les macros des plats sont des **moyennes** pour une assiette normale. Tu peux corriger la quantité avant de valider. Si un plat est inconnu, il suffit d'indiquer ses kcal : l'appli estime les macros (20 % protéines, 45 % glucides, 35 % lipides) et retient le plat pour la suite.

## 5. Marques, photos et activités

- **Produits de marque** : écris par exemple « pâtes protéinées Barilla » ou « skyr Danone ». L'appli cherche la fiche du produit dans Open Food Facts, une base gratuite et collaborative de produits vendus en France, et l'applique si elle correspond. Le bouton « Autres produits » permet d'en choisir une autre. Le produit est ensuite mémorisé et fonctionne même hors connexion.
- **Claude (facultatif)** : avec une clé API Claude, créée sur platform.claude.com et enregistrée dans **Photo** ou **Réglages**, tu peux :
  - prendre en photo ton assiette ou un emballage. Si un tableau nutritionnel est lisible, ce sont ses chiffres qui sont utilisés ;
  - décrire un repas : Claude cherche la fiche des marques sur leur site ou sur le web.

  Une analyse coûte environ 2 à 5 centimes. La clé reste sur le téléphone et n'est jamais incluse dans les sauvegardes exportées.
- **Autres activités** : dans **Séance**, sous « Autre activité », écris par exemple « pilates 45 min ». Les calories de l'activité s'ajoutent à ta dépense du jour.
