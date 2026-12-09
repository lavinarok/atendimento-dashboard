use super::GESTTA_HOST_SUFFIX;

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct RedirectAuth {
    pub jwt: String,
    pub onvio_env: Option<String>,
}

fn extract_param_from_form_encoded(input: &str, name: &str) -> Option<String> {
    let trimmed = input.trim_start_matches('?').trim_start_matches('#');
    if trimmed.is_empty() {
        return None;
    }

    url::form_urlencoded::parse(trimmed.as_bytes())
        .find(|(key, _)| key == name)
        .map(|(_, value)| value.into_owned())
}

fn find_redirect_param(redirect_url: &reqwest::Url, name: &str) -> Option<String> {
    if let Some(value) = redirect_url
        .query_pairs()
        .find(|(key, _)| key == name)
        .map(|(_, value)| value.into_owned())
    {
        return Some(value);
    }

    if let Some(fragment) = redirect_url.fragment() {
        if let Some(value) = extract_param_from_form_encoded(fragment, name) {
            return Some(value);
        }

        if let Some((_, fragment_query)) = fragment.split_once('?') {
            if let Some(value) = extract_param_from_form_encoded(fragment_query, name) {
                return Some(value);
            }
        }
    }

    None
}

fn normalize_jwt(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed
        .get(..4)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("JWT "))
    {
        format!("JWT {}", trimmed[4..].trim())
    } else {
        format!("JWT {trimmed}")
    }
}

fn parse_gestta_redirect(location: &str) -> Result<reqwest::Url, String> {
    let redirect_url =
        reqwest::Url::parse(location).map_err(|_| "Redirect de autenticação inválido.".to_string())?;
    let host = redirect_url.host_str().unwrap_or_default();

    if redirect_url.scheme() != "https"
        || !(host == GESTTA_HOST_SUFFIX || host.ends_with(&format!(".{GESTTA_HOST_SUFFIX}")))
    {
        return Err("Redirect de autenticação inválido.".into());
    }

    Ok(redirect_url)
}

pub(super) fn extract_gestta_jwt_from_location(location: &str) -> Result<String, String> {
    let redirect_url = parse_gestta_redirect(location)?;

    if let Some(token) = find_redirect_param(&redirect_url, "token") {
        if !token.trim().is_empty() {
            return Ok(normalize_jwt(&token));
        }
    }

    Err("JWT Gestta não encontrado no redirect".into())
}

pub(super) fn extract_messenger_auth_from_location(
    location: &str,
) -> Result<RedirectAuth, (u16, String)> {
    let redirect_url = parse_gestta_redirect(location)
        .map_err(|_| (502, "Redirect de autenticação do Messenger inválido.".to_string()))?;

    let fragment = redirect_url.fragment().unwrap_or_default();
    let path = redirect_url.path();
    if fragment.contains("/auth/error") || path.contains("/auth/error") {
        let code = find_redirect_param(&redirect_url, "code")
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let message = find_redirect_param(&redirect_url, "message")
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        let status = code
            .as_deref()
            .and_then(|c| c.parse::<u16>().ok())
            .filter(|&n| (400..=599).contains(&n))
            .unwrap_or(502);

        let detail = match (code.as_deref(), message.as_deref()) {
            (Some(c), Some(m)) => format!("{c}: {m}"),
            (Some(c), None) => c.to_string(),
            (None, Some(m)) => m.to_string(),
            (None, None) => "erro não especificado".to_string(),
        };

        return Err((status, format!("O Messenger recusou a autenticação ({detail}).")));
    }

    if let Some(token) = find_redirect_param(&redirect_url, "token") {
        if !token.trim().is_empty() {
            let onvio_env = find_redirect_param(&redirect_url, "env")
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            return Ok(RedirectAuth {
                jwt: normalize_jwt(&token),
                onvio_env,
            });
        }
    }

    if fragment.contains("/auth/onboarding/pending") {
        return Err((
            403,
            "O Messenger ainda está com o onboarding pendente para esta conta.".into(),
        ));
    }

    Err((502, "JWT do Messenger não encontrado no redirect.".into()))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn accepts_only_gestta_https_redirects() {
        for url in [
            "https://app.gestta.com.br/?token=test",
            "https://app.gestta.com.br/#/login?token=test",
        ] {
            assert_eq!(extract_gestta_jwt_from_location(url).unwrap(), "JWT test");
        }
        assert!(
            extract_gestta_jwt_from_location("https://gestta.com.br.invalid/?token=test").is_err()
        );
    }

    #[test]
    fn extracts_messenger_auth_and_env() {
        assert_eq!(
            extract_messenger_auth_from_location(
                "https://app.gestta.com.br/attendance/#/auth/redirect?token=abc&env=prod"
            )
            .unwrap(),
            RedirectAuth {
                jwt: "JWT abc".into(),
                onvio_env: Some("prod".into()),
            }
        );
        assert_eq!(
            extract_messenger_auth_from_location(
                "https://app.gestta.com.br/attendance/#/auth/redirect?token=abc"
            )
            .unwrap(),
            RedirectAuth {
                jwt: "JWT abc".into(),
                onvio_env: None,
            }
        );
    }

    #[test]
    fn rejects_messenger_error_and_untrusted_redirects() {
        let err = extract_messenger_auth_from_location(
            "https://app.gestta.com.br/attendance/#/auth/error?code=401&message=json.web.token.error",
        )
        .unwrap_err();
        assert_eq!(err.0, 401);
        assert!(err.1.contains("401"));
        assert!(err.1.contains("json.web.token.error"));

        let untrusted = extract_messenger_auth_from_location(
            "https://gestta.com.br.invalid/attendance/#/auth/redirect?token=abc",
        )
        .unwrap_err();
        assert_eq!(untrusted.0, 502);
    }
}
