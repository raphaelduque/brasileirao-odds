# Brasileirão Odds

Projeto de engenharia de dados e análise das odds médias de fechamento do Campeonato Brasileiro Série A. O pipeline parte do histórico de 2023 a 2025 e inclui as temporadas posteriores à medida que entram na fonte. A análise de 2026 mede quais clubes superaram a expectativa do mercado, quais tropeçaram como favoritos e quanto teria rendido uma aposta fixa na vitória de cada clube. [Fonte dos dados](https://football-data.co.uk/brazil.php)

## Pipeline na AWS

```text
Football-Data.co.uk → Glue → S3 (CSV bruto e Parquet validado) → Athena
                         ↑
             EventBridge Scheduler → Step Functions
```

| Arquivo | Função |
|---|---|
| `pipeline.yaml` | Infraestrutura do S3, catálogo Glue, workgroup Athena, orquestração e agendamento. |
| `ingest.py` | Download, validação, comparação com a versão anterior e publicação do Parquet. |
| `team_matches.sql` | Probabilidades ajustadas, resultados e lucro simulado por equipe e jogo. |
| `rankings.sql` | Rankings por temporada e mando, zebras e tropeços do favorito. |
| `deploy.ps1` | Provisionamento, primeira carga e verificações no Athena. |

## Dados e consultas

- `raw/football-data/` guarda o CSV integral por hash SHA-256.
- `quality/` registra contagens por temporada e partidas incluídas, alteradas ou removidas desde a versão publicada.
- `silver/matches/` guarda a versão validada em Parquet. Um arquivo com cabeçalho inválido, duplicatas, placares inconsistentes, odds inválidas ou temporadas iniciais incompletas falha antes de substituir a publicação.
- `team_matches` traz uma linha por partida e equipe. `rankings` agrega por temporada e mando, com `season IS NULL` para o histórico inteiro e `venue = 'geral'` para todos os mandos.

Para ver os clubes que superaram a expectativa de mercado em 2025, selecione o banco `brasileirao_odds` e o workgroup `brasileirao-odds` no Athena.

```sql
SELECT team, games, actual_wins, expected_wins, wins_above_expected, simulated_roi_pct
FROM rankings
WHERE season = 2025 AND venue = 'geral'
ORDER BY surprise_rank, team;
```

O ROI simula uma unidade apostada na vitória do clube por partida, usando a odd média original. Uma vitória rende `odd - 1` unidades líquidas. Empate ou derrota rende `-1`. As probabilidades usadas nas vitórias esperadas seguem o ajuste proporcional `(1 / odd) / soma(1 / odd)` sobre os três resultados. `upset_wins` conta vitórias com probabilidade ajustada abaixo de 25%.

Um clube é favorito quando sua probabilidade ajustada de vitória é maior que 50%. Um empate ou uma derrota nessa condição conta como tropeço. A taxa é a porcentagem de tropeços entre os jogos como favorito e fica nula quando o clube não teve jogos elegíveis no recorte.

```sql
SELECT team, favorite_games, favorite_draws, favorite_losses,
       favorite_stumbles, favorite_stumble_rate_pct
FROM rankings
WHERE season = 2026 AND venue = 'geral' AND favorite_games > 0
ORDER BY favorite_stumbles DESC, favorite_games DESC, team;
```

## Novas temporadas e ligas

- **Novas temporadas da Série A.** A ingestão semanal inclui jogos publicados no mesmo CSV com `Season >= 2023`. Para validar uma temporada encerrada, confira a contagem esperada de jogos e a cobertura das odds antes de divulgar o ranking.
- **Outras ligas.** O pipeline atual aceita somente a Série A brasileira. Antes de acrescentar um segundo feed, inclua um identificador de competição na chave das partidas, no catálogo e nas partições lógicas dos rankings. Documente o calendário da liga, a semântica das odds de fechamento, a cobertura por temporada e a origem dos dados. Ligas com temporadas que atravessam dois anos também exigem adaptar a validação atual de datas.

O repositório guarda código, documentação e os extratos usados pelo site. O CSV bruto fica disponível na fonte, e as versões ingeridas ficam no S3 privado. Planilhas locais e arquivos de credenciais ficam fora do Git.

## Explorador no GitHub Pages

A pasta `docs/` contém o site. O navegador lê o JSON da temporada selecionada e calcula os rankings pelo saldo de vitórias, seguindo as mesmas regras das views do Athena. Os filtros de mando e clube funcionam no navegador. Os detalhes mostram as odds médias de fechamento, os placares, as probabilidades ajustadas e um índice de surpresa de 0 a 100. O índice é `100 × (1 − probabilidade ajustada do resultado ocorrido)`, considerando vitória, empate ou derrota.

Ao lado do ranking, o site mostra até cinco partidas com maior índice no recorte, considerando vitórias e tropeços de favoritos. Na visão geral, cada partida aparece uma vez. Quando a vitória de um clube coincide com o tropeço do outro, a tabela destaca o vencedor.

No detalhamento de um clube, a opção **Linha do Tempo** acumula o saldo de vitórias a cada jogo. O número de cada jogo segue a ordem cronológica da temporada e é preservado nos filtros de mando. Passe sobre um ponto ou selecione-o para ver o placar, a odd e o índice de surpresa daquela partida.

Para atualizar o recorte publicado, execute os comandos na raiz do repositório. O exportador reutiliza as validações do pipeline e aceita um CSV salvo com `--input BRA.csv` para reproduzir um recorte anterior.

```powershell
python export_site.py
python -m http.server 8000 --directory docs
```

Abra `http://localhost:8000/` para conferir a página. O GitHub Pages publica a pasta `/docs` da branch `main` quando uma atualização é enviada ao GitHub. Atualizar a base na AWS e atualizar os arquivos do site são operações independentes.

## Implantação

`deploy.ps1` recebe o perfil e a Região do AWS CLI. Ele provisiona o stack, carrega o script do Glue, executa o fluxo, instala as views do Athena e verifica contagens e reexecução antes de habilitar a atualização semanal às terças, às 9h no horário de Brasília. O exemplo usa Ohio, a Região selecionada do projeto original.

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\deploy.ps1 -Profile meu-perfil-aws -Region us-east-2
```

O parâmetro `-AwsCli` aceita o caminho completo do executável quando `aws` não está no PATH. O histórico de execução fica no Step Functions. Os logs ficam em `/aws-glue/python-jobs/output` e `/aws-glue/python-jobs/error` no CloudWatch.
