# AprovaMe

App de estudos para concursos públicos. Um robô busca todos os dias os concursos com inscrições abertas em fontes públicas e gratuitas, e o app mostra a lista com filtros, a prévia de cada concurso, o plano de estudo, as questões e os alertas.

## Como funciona

- `robo/buscar.mjs` é o robô. Ele lê a lista pública do [PCI Concursos](https://www.pciconcursos.com.br/concursos/), com concursos e vagas para professor, e os editais de abertura dos diários oficiais municipais pelo [Querido Diário](https://queridodiario.ok.org.br). O resultado vai para `dados/concursos.json`.
- `dados/vistos.json` guarda os concursos já vistos. Assim o robô sabe quais são novos e o app pode gerar alertas.
- `index.html` é o app. Ele lê `dados/concursos.json`.
- `.github/workflows/robo-diario.yml` roda o robô todo dia às 6h (horário de Brasília), guarda os dados no repositório e publica o app no GitHub Pages.

## Rodar no computador

Precisa do Node 18 ou mais novo, sem nenhuma instalação extra:

```
npm run buscar
```

Para ver o app, sirva a pasta por HTTP, por exemplo com `npx serve .`, e abra o endereço que aparecer. Abrir o `index.html` direto do disco não carrega os dados.

## Custos

Nenhum, desde que o repositório seja público: o GitHub Actions e o GitHub Pages são gratuitos para repositórios públicos. Cada execução leva cerca de 1 minuto.
