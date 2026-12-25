# AprovaMe

App de estudos para concursos públicos. Um robô busca todos os dias os concursos com inscrições abertas em fontes públicas e gratuitas, e o app mostra a lista com filtros, a prévia de cada concurso, o plano de estudo, as questões e os alertas.

## Como funciona

- `robo/buscar.mjs` é o robô. Ele lê a lista pública do [PCI Concursos](https://www.pciconcursos.com.br/concursos/), com concursos e vagas para professor, e os editais de abertura dos diários oficiais municipais pelo [Querido Diário](https://queridodiario.ok.org.br). O resultado vai para `dados/concursos.json`.
- `dados/detalhes.json` guarda, para cada concurso, a lista completa de cargos e um resumo do edital, lidos uma única vez na página do concurso. Assim a busca encontra cargos como "analista" ou "informática" mesmo quando a lista diz só "Vários cargos". Ao classificar, o robô separa os concursos por área (podem ser várias), por esfera e por vínculo: efetivo, temporário ou substituto, ou estágio.
- `dados/vistos.json` guarda os concursos já vistos. Assim o robô sabe quais são novos e o app pode gerar alertas.
- `index.html` é o app. Ele lê `dados/concursos.json`.
- `estudo.js` é a aba **Meu estudo**, o robô de estudo. Tudo funciona no navegador, sem servidor:
  - missões do dia montadas a partir do concurso foco e do seu desempenho;
  - treino com questões reais do ENEM ([enem.dev](https://enem.dev), de 2010 a 2023) e do banco do app (`questoes.js`, com nível fácil, médio ou difícil). O robô nunca troca a disciplina escolhida: quando as questões inéditas acabam, repete as mais antigas e avisa;
  - revisão espaçada dos erros: cada erro volta em 1, 3, 7, 15 e 30 dias;
  - pesquisa na Wikipédia em português, com o texto aberto dentro do site e anotações;
  - perfil de habilidades com radar, evolução de 14 dias, nível e conquistas;
  - tutor de IA opcional com a chave gratuita do Google AI Studio (Gemini). A chave fica só no navegador da pessoa. Sem a chave, o tutor funciona em modo básico, respondendo pela Wikipédia.

  O progresso fica salvo no navegador, e a aba Minhas habilidades permite copiar e restaurar um backup.
- `.github/workflows/robo-diario.yml` roda o robô todo dia às 6h (horário de Brasília), guarda os dados no repositório e publica o app no GitHub Pages.

## Rodar no computador

Precisa do Node 18 ou mais novo, sem nenhuma instalação extra:

```
npm run buscar
```

Para ver o app, sirva a pasta por HTTP, por exemplo com `npx serve .`, e abra o endereço que aparecer. Abrir o `index.html` direto do disco não carrega os dados.

## Custos

Nenhum, desde que o repositório seja público: o GitHub Actions e o GitHub Pages são gratuitos para repositórios públicos. Cada execução leva cerca de 1 minuto.
